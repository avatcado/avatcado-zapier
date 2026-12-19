import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { verifyClient, verifyTests } from "./checks.mjs";
import { pair } from "./pair.mjs";

const [work, destination] = process.argv.slice(2).map((value) => resolve(value));
assert.match(process.version, /^v22\./);
const sdk = join(work, "reviewed/client.tgz");
const source = join(work, "project");
const app = join(work, "application");
const installed = join(work, "consumer");
const fromSource = join(work, "source-consumer");
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const save = (file, obj) => writeFileSync(file, JSON.stringify(obj, null, 2) + "\n");
const hash = (file, algo = "sha256", format = "hex") => createHash(algo).update(readFileSync(file)).digest(format);
const pkg = read("package.json");
const lock = read("scripts/dependencies.lock.json");
assert.equal(pkg.private, true);
assert.equal(pkg.name, "@avatcado/zapier");
assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
assert.equal(pkg.dependencies["@avatcado/node"], "^0.10.0");
assert.equal(pkg.dependencies["zapier-platform-core"], pkg.devDependencies["zapier-platform-cli"]);
const bootstrap = structuredClone(pkg);
delete bootstrap.dependencies["@avatcado/node"];
for (const name of ["name", "version", "dependencies", "devDependencies", "engines"]) {
  assert.deepEqual(bootstrap[name], lock.packages[""][name], "Refresh the reviewed development lock.");
}
for (const [name, entry] of Object.entries(lock.packages)) {
  if (!name) continue;
  assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//);
  assert.match(entry.integrity, /^sha512-/);
}
assert.ok(!lock.packages["node_modules/@avatcado/node"]);

// Validate and package without a developer login, Zapier telemetry or open network sockets.
const home = join(work, "cli-home");
mkdirSync(home);
const offline = {
  HOME: home, XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache"),
  PATH: process.env.PATH, TMPDIR: work, CI: "true", DISABLE_ZAPIER_ANALYTICS: "1",
  NO_UPDATE_NOTIFIER: "1", NODE_OPTIONS: "--require " + JSON.stringify(resolve("scripts/no-network.cjs")),
};

function run(cwd, command, args) {
  try {
    return execFileSync(command, args, { cwd, env: command === "npm" ? process.env : offline, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 8_000_000 });
  } catch (error) {
    if (error.stdout) console.error(error.stdout.slice(-2400));
    throw new Error("A required local command failed.");
  }
}

const node = (cwd, ...args) => run(cwd, process.execPath, args);
const npm = (cwd, ...args) => run(cwd, "npm", ["--ignore-scripts", "--no-audit", "--no-fund", ...args]);
const cli = join(source, "node_modules/.bin/zapier-platform");
const appFiles = [
  "package.json", "index.js", "src/connection.js", "src/fields.js", "src/monitoring.js", "src/validation.js",
];
const sourceFiles = [...appFiles, "LICENSE", ".gitignore"];
const testFiles = ["tests", "examples", "scripts/no-network.cjs"];
function copy(files, target) {
  for (const name of files) cpSync(name, join(target, name), { recursive: true });
}

function exercise(target) {
  copy(testFiles, target);
  const report = node(target, "--test", "--test-reporter=tap", "--experimental-test-coverage",
    "--test-coverage-include=index.js", "--test-coverage-include=src/*.js", "--test-coverage-lines=95",
    "--test-coverage-branches=90", "--test-coverage-functions=95", "tests/platform.test.js");
  verifyTests(report);
  console.log(target.split("/").at(-1), report.match(/# pass \d+/)[0]);
  assert.equal(node(target, "examples/supplier-review.js").trim(), [
    "registered -> Match supplier identity",
    "unregistered -> Ask supplier to confirm registration",
    "malformed -> Correct the number",
    "pending -> Hold for recheck",
    "review -> Review source",
    "Batch row 3 needs a recheck",
  ].join("\n"));
}

const spec = JSON.parse(run(work, "tar", ["-xOf", sdk, "package/package.json"]));
verifyClient(spec);

mkdirSync(source);
copy(sourceFiles, source);
save(join(source, "package.json"), bootstrap);
save(join(source, "package-lock.json"), lock);
npm(source, "ci");
npm(source, "install", "--offline", "--no-save", sdk);
copyFileSync("package.json", join(source, "package.json"));
assert.deepEqual(read(join(source, "node_modules/@avatcado/node/package.json")), spec);
exercise(source);

// Prove that the offline schema check really rejects an invalid definition.
const entry = join(source, "index.js");
writeFileSync(entry, 'module.exports = { version: "bad" };\n');
const negative = spawnSync(cli, ["validate", "--without-style"], { cwd: source, env: offline, encoding: "utf8" });
assert.equal(negative.status, 1);
assert.match(negative.stdout + negative.stderr, /structurally invalid/);
copyFileSync("index.js", entry);

function runtime(target) {
  const exact = structuredClone(lock);
  exact.packages[""].dependencies = pkg.dependencies;
  exact.packages["node_modules/@avatcado/node"] = {
    version: "0.10.0", resolved: "file:" + relative(target, sdk),
    integrity: "sha512-" + hash(sdk, "sha512", "base64"), license: spec.license, engines: spec.engines,
  };
  const path = join(target, "package-lock.json");
  save(path, exact);
  npm(target, "ci", "--offline", "--omit=dev");
  npm(target, "ls", "--omit=dev", "--depth=0");
  renameSync(path, target + ".lock.json");
  const sdkEntry = "node_modules/@avatcado/node/dist/index.js";
  assert.equal(hash(join(target, sdkEntry)), hash(join(source, sdkEntry)));
  assert.equal(read(join(target, "node_modules/@avatcado/node/package.json")).version, "0.10.0");
}

mkdirSync(app);
copy(sourceFiles, app);
runtime(app);
// This temporary file only selects license notices. It never contains an app ID.
save(join(app, ".zapierapprc"), { includeInBuild: ["/(?:license|licence|notice)(?:\\.md|\\.txt)?$"] });
const validation = run(app, cli, ["validate", "--without-style"]);
assert.match(validation, /structurally sound/);
console.log(validation.trim());
// Default build additionally contacts Zapier. Structural validation above is mandatory.
run(app, cli, ["build", "--skip-dep-install", "--skip-validation"]);
const zip = join(app, "build/build.zip");
const sourceZip = join(app, "build/source.zip");

function verifyNames(names, executable) {
  assert.equal(new Set(names).size, names.length);
  for (const name of names) {
    assert.ok(!name.startsWith("/") && !name.includes("\\") && !name.split("/").includes(".."));
    assert.doesNotMatch(name, /(?:^|\/)(?:\.env.*|\.git|\.zapier.*|\.npmrc|\.bin|zapier-platform-cli|tests|examples|scripts)(?:$|\/)/i);
  }
  const roots = names.filter((file) => !file.startsWith("node_modules/")).sort();
  const expected = executable ? [...appFiles, "LICENSE", "definition.json", "zapierwrapper.js"] : [...sourceFiles];
  assert.deepEqual(roots, expected.sort());
  if (!executable) assert.equal(names.length, roots.length);
  else {
    for (const file of ["@avatcado/node/dist/index.js", "@avatcado/node/LICENSE", "zapier-platform-core/LICENSE"]) {
      assert.ok(names.includes("node_modules/" + file), "Missing packaged file " + file);
    }
  }
}

function extract(file, target, executable) {
  const names = run(app, "unzip", ["-Z1", file]).trim().split(/\r?\n/);
  verifyNames(names, executable);
  for (const extra of [".env", ".zapierapprc", "tests/fixtures/contract-v1.json", "../secret"]) {
    assert.throws(() => verifyNames([...names, extra], executable));
  }
  assert.throws(() => verifyNames(names.filter((name) => name !== "index.js"), executable));
  assert.doesNotMatch(run(app, "unzip", ["-Z", "-l", file]), /^l[rwx-]{9}/m);
  mkdirSync(target);
  run(app, "unzip", ["-qq", file, "-d", target]);
  for (const name of names) {
    if (appFiles.includes(name) || name.startsWith("node_modules/") || name === "LICENSE") {
      assert.equal(hash(join(target, name)), hash(join(app, name)), name);
    }
  }
}

extract(zip, installed, true);
extract(sourceZip, fromSource, false);
const definition = read(join(installed, "definition.json"));
assert.equal(definition.version, pkg.version);
assert.equal(definition.platformVersion, pkg.dependencies["zapier-platform-core"]);
assert.equal(definition.flags.skipHttpPatch, true);
assert.equal(Object.keys(definition.creates).length, 3);
assert.equal(definition.triggers.recent_delivery.operation.canPaginate, true);
assert.equal(definition.triggers.failed_webhook_delivery.operation.canPaginate, undefined);
assert.doesNotMatch(JSON.stringify(definition), /(?:avat|vtly)_(?:test|live)_|whsec_|file:|127\.0\.0\.1/i);
runtime(fromSource);
exercise(fromSource);
exercise(installed);
copyFileSync("scripts/consumer.js", join(installed, "consumer.js"));
copyFileSync("tests/fixtures/contract-v1.json", join(installed, "contract-v1.json"));
for (const bad of [undefined, "http://localhost:3000", "https://api.avatcado.com", "http://127.0.0.1:8080/path", "http://127.0.0.1:65536"]) {
  const env = { ...offline, AVATCADO_BASE_URL: bad };
  const blocked = spawnSync(process.execPath, ["consumer.js", "--gateway"], { cwd: installed, env, encoding: "utf8" });
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /Installed consumer failed/);
  assert.doesNotMatch(blocked.stderr, /avat_test|vtly_|whsec_/);
}
assert.match(npm(installed, "run", "--silent", "example"), /Batch row 3 needs a recheck/);
assert.match(npm(installed, "test", "--silent"), /# fail 0/);
console.log(node(installed, "consumer.js").trim());
const entries = [
  { name: "avatcado-zapier-" + pkg.version + ".zip", bytes: readFileSync(zip) },
  { name: "avatcado-zapier-source-" + pkg.version + ".zip", bytes: readFileSync(sourceZip) },
];
const candidate = "avatcado-zapier-pair-" + pkg.version + ".zip";
const paired = join(work, candidate);
writeFileSync(paired, pair(pkg.version, entries), { flag: "wx" });
assert.deepEqual(run(work, "unzip", ["-Z1", paired]).trim().split(/\r?\n/), entries.map(entry => entry.name));
for (const { name, bytes } of entries) {
  const extracted = execFileSync("unzip", ["-p", paired, name], { env: offline, maxBuffer: 25 * 1024 * 1024 });
  assert.deepEqual(extracted, bytes);
  console.log(createHash("sha256").update(bytes).digest("hex"), name);
}
copyFileSync(paired, join(destination, candidate));
console.log(hash(join(destination, candidate)), candidate);
console.log("Installed consumer", installed);
