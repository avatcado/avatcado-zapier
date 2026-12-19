"use strict";

const assert = require("node:assert/strict");
const { call, prepare, restore, verify, fixture } = require("../tests/harness");

// Example of the conditions to put in Paths by Zapier. This workflow requires
// a fresh source. A valid number alone says nothing about the sale or identity.
function route(row) {
  if (row.simulated !== false) return "Test run";
  return nextStep(row);
}

function nextStep(row) {
  switch (row.outcome) {
    case "registered": return row.cached ? "Review cached evidence" : "Match supplier identity";
    case "unregistered": return "Ask supplier to confirm registration";
    case "malformed": return "Correct the number";
    case "pending": return "Hold for recheck";
    default: return "Review source";
  }
}

async function example() {
  const cases = [
    ["valid", "Match supplier identity"],
    ["invalid", "Ask supplier to confirm registration"],
    ["malformed", "Correct the number"],
    ["unavailable", "Hold for recheck"],
    ["fallback", "Review source"],
  ];
  try {
    for (const [id, expected] of cases) {
      const { request } = fixture(id);
      const input = Object.fromEntries(new URL(request.path, "https://example.test").searchParams);
      prepare(id);
      const row = await call("creates.validate_vat", input);
      verify(request);
      assert.equal(route(row), "Test run");
      // Preview each branch locally. The workflow itself always starts with route().
      const decision = nextStep(row);
      assert.equal(decision, expected);
      console.log(row.outcome + " -> " + decision);
    }
    const { request } = fixture("batch-mixed");
    prepare("batch-mixed");
    const result = await call("creates.validate_vat_batch", {
      items: request.body.vat_numbers.map((vat_number) => ({ vat_number })),
    });
    verify(request);
    assert.ok(result.results.every(row => route(row) === "Test run"));
    assert.deepEqual(result.results.filter((row) => row.outcome === "pending").map((row) => row.position), [3]);
    console.log("Batch row 3 needs a recheck");
  } finally {
    restore();
  }
}

example().catch(() => {
  console.error("Offline example failed. Check the installed dependencies and fixtures.");
  process.exitCode = 1;
});
