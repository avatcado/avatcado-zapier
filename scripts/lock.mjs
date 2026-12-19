import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const pkg = JSON.parse(readFileSync("package.json"));
delete pkg.dependencies["@avatcado/node"];
const work = mkdtempSync(join(tmpdir(), "avatcado-zapier-lock-"));
writeFileSync(join(work, "package.json"), JSON.stringify(pkg));
execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"],
  { cwd: work, stdio: "inherit" });
copyFileSync(join(work, "package-lock.json"), "scripts/dependencies.lock.json");
