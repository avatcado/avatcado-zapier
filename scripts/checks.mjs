import assert from "node:assert/strict";

export function verifyClient(spec) {
  assert.equal(spec.name, "@avatcado/node");
  assert.equal(spec.version, "0.10.0", "Verify the reviewed Node 0.10.0 release candidate.");
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    assert.deepEqual(spec[field] ?? {}, {}, "Review unexpected SDK dependencies.");
  }
  assert.deepEqual(spec.bundleDependencies ?? spec.bundledDependencies ?? [], []);
}

export function verifyTests(report) {
  const count = /^# pass (\d+)$/m.exec(report);
  assert.ok(count && Number(count[1]) >= 127, "A mandatory native test is missing.");
  for (const state of ["fail", "skipped", "todo", "cancelled"]) {
    assert.match(report, new RegExp("^# " + state + " 0$", "m"));
  }
}
