import assert from "node:assert/strict";
import test from "node:test";
import { verifyClient, verifyTests } from "./checks.mjs";

test("the reviewed SDK must be the exact dependency-free release", () => {
  const spec = { name: "@avatcado/node", version: "0.10.0" };
  verifyClient(spec);
  for (const extra of [
    { version: "0.9.0" }, { version: "0.10.0-rc.1" }, { version: "0.10.1" }, { version: undefined },
    { name: "unrelated" }, { dependencies: { surprise: "1" } }, { optionalDependencies: { surprise: "1" } },
  ]) assert.throws(() => verifyClient({ ...spec, ...extra }));
});

test("incomplete or skipped native checks block packaging", () => {
  const report = "# pass 127\n# fail 0\n# skipped 0\n# todo 0\n# cancelled 0\n";
  verifyTests(report);
  assert.throws(() => verifyTests(report.replace("127", "12")));
  for (const state of ["fail", "skipped", "todo", "cancelled"]) {
    assert.throws(() => verifyTests(report.replace(state + " 0", state + " 1")));
    assert.throws(() => verifyTests(report.replace(state, "removed")));
  }
});

test("the outer ZIP binds both original files in a stable order without rewriting the CLI archives", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { pair } = await import("./pair.mjs");
  const entries = [
    { name: "avatcado-zapier-0.1.0.zip", bytes: Buffer.from([80, 75, 3, 4, 17]) },
    { name: "avatcado-zapier-source-0.1.0.zip", bytes: Buffer.from([80, 75, 3, 4, 19]) },
  ];
  const first = pair("0.1.0", entries);
  assert.deepEqual(pair("0.1.0", entries), first);
  const work = mkdtempSync(join(tmpdir(), "pair-check-"));
  try {
    const file = join(work, "copy.zip");
    writeFileSync(file, first, { flag: "wx" });
    assert.deepEqual(execFileSync("unzip", ["-Z1", file], { encoding: "utf8" }).trim().split("\n"), entries.map(entry => entry.name));
    for (const entry of entries) assert.deepEqual(execFileSync("unzip", ["-p", file, entry.name]), entry.bytes);
  } finally { rmSync(work, { recursive: true }); }

  const [build, source] = entries;
  const changed = { ...source, bytes: Buffer.from([80, 75, 3, 4, 21]) };
  assert.notDeepEqual(pair("0.1.0", [build, changed]), first);
  assert.throws(() => pair("0.2.0", entries));
  assert.throws(() => pair("../0.1.0", entries));
  for (const invalid of [[build], [build, build], [source, build], [...entries, source],
    [build, { ...source, name: "../" + source.name }], [build, { ...source, bytes: Buffer.alloc(0) }],
    [build, { ...source, bytes: Buffer.alloc(25 * 1024 * 1024) }]]) {
    assert.throws(() => pair("0.1.0", invalid));
  }
});
