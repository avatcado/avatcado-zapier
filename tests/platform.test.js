"use strict";

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { app, account, fixture, prepare, restore, call, deliveryOptions, verify, requests } = require("./harness");
after(restore);

const vat = "creates.validate_vat";
const eori = "creates.validate_eori";
const batch = "creates.validate_vat_batch";
const rate = "searches.find_vat_rate";
const delivery = "searches.find_webhook_delivery";
const updates = "triggers.vat_rate_updated";
const failures = "triggers.failed_webhook_delivery";
const recent = "triggers.recent_delivery";
const deliveryId = fixture("delivery").response.body.data.id;
const mixedItems = () => fixture("batch-mixed").request.body.vat_numbers.map(vat_number => ({ vat_number }));
const vatInput = { vat_number: "DE111111111" };
const isPrivate = /avat_test|vtly_|whsec_|https?:|webhooks.example.test|sha256=|request_payload|response_body|secret receiver|Test GmbH|Berlin, Germany/i;

test("The app exposes checks, searches and polling only", () => {
  assert.deepEqual(Object.keys(app.creates).sort(), ["validate_eori", "validate_vat", "validate_vat_batch"]);
  assert.deepEqual(Object.keys(app.searches).sort(), ["find_vat_rate", "find_webhook_delivery"]);
  assert.deepEqual(Object.keys(app.triggers).sort(), ["failed_webhook_delivery", "recent_delivery", "vat_rate_updated"]);
  assert.ok(app.triggers.recent_delivery.display.hidden);
  for (const trigger of Object.values(app.triggers)) {
    assert.equal(trigger.operation.type, "polling");
    assert.equal(trigger.operation.performSubscribe, undefined);
  }
  assert.ok(app.flags.skipHttpPatch);
  assert.equal(app.flags.cleanInputData, false);
  assert.equal(app.authentication.fields.find((field) => field.key === "apiKey").type, "password");
  assert.equal(app.authentication.connectionLabel, "{{bundle.inputData.connection_name}}");
  for (const feature of [...Object.values(app.creates), ...Object.values(app.searches), ...Object.values(app.triggers)]) {
    const { outputFields, sample, inputFields = [] } = feature.operation;
    assert.ok(outputFields.length > 0);
    for (const field of outputFields) {
      assert.ok(field.label);
      if (field.primary) assert.ok(sample[field.key]);
    }
    for (const key of Object.keys(sample)) assert.ok(outputFields.some((field) => field.key === key));
    for (const input of inputFields) {
      assert.doesNotMatch(input.key, /secret|key|token|password|url|endpoint/i);
    }
    assert.doesNotMatch(JSON.stringify(sample), isPrivate);
  }
});

for (const [prefix, mode] of [["avat_test", "Test"], ["vtly_test", "Test"], ["avat_live", "Live"]]) {
  test("Credential check uses a read-only request and a safe " + prefix + " label", async () => {
    prepare("rates");
    const apiKey = prefix + "_synthetic";
    const result = await call("auth", {}, { ...account, apiKey });
    verify(fixture("rates").request, apiKey);
    assert.deepEqual(result, { connection_name: "Finance NL (" + mode + ")" });
  });
}

for (const change of [{ apiKey: "" }, { apiKey: "no" }, { apiKey: "avat_test_bad\nvalue" },
  { accountLabel: account.apiKey }, { accountLabel: " " }, { accountLabel: "{{bundle.authData.apiKey}}" },
  { accountLabel: "A".repeat(51) }]) {
  test("Invalid account input stops locally " + Object.keys(change)[0], async () => {
    prepare();
    await assert.rejects(call("auth", {}, { ...account, ...change }), (error) => !isPrivate.test(error.message));
    assert.equal(requests.length, 0);
  });
}

test("A missing user credential cannot inherit a key from the process", async () => {
  prepare();
  process.env.AVATCADO_API_KEY = "avat_test_ambient";
  try {
    await assert.rejects(call(vat, vatInput, { accountLabel: "Finance" }));
    assert.equal(requests.length, 0);
  } finally {
    delete process.env.AVATCADO_API_KEY;
  }
});

for (const [outcome, ids] of Object.entries({
  registered: ["valid", "missing-details", "gst", "requester", "eori-eu", "eori-uk", "eori-missing-details"],
  unregistered: ["invalid", "not-registered", "eori-invalid"],
  malformed: ["malformed", "eori-malformed"],
  review: ["stale", "stale-accepted", "fallback", "fallback-accepted"],
  pending: ["unavailable", "stale-requester", "fallback-free", "fallback-requester", "fallback-disabled", "eori-unavailable"],
})) {
  for (const id of ids) test(id + " returns " + outcome + " without private details", async () => {
    const { request, response } = fixture(id);
    const input = Object.fromEntries(new URL(request.path, "https://example.test").searchParams);
    prepare(id);
    const result = await call(id.startsWith("eori") ? eori : vat, { ...input, include_company: "false" });
    verify(request);
    assert.equal(result.outcome, outcome);
    assert.equal(result.simulated, true);
    assert.equal(result.request_id, response.body.meta.request_id);
    assert.equal(result.valid, response.body.data?.valid ?? null);
    assert.doesNotMatch(JSON.stringify(result), isPrivate);
    if (response.body.error) {
      assert.equal(result.error_code, response.body.error.code);
      if (response.headers["retry-after"]) assert.equal(result.retry_after_seconds, Number(response.headers["retry-after"]));
    } else {
      assert.equal(result.source, response.body.meta.source);
      assert.equal(result.source_status, response.body.meta.source_status);
      assert.equal(result.cached, response.body.meta.cached);
      assert.equal(result.stale, response.body.meta.stale);
      assert.equal(result.company_available, response.body.data.company !== null);
      assert.equal(result.company_name, undefined);
      assert.equal(result.consultation_number, response.body.data.consultation_number);
    }
  });
}

test("Explicit company consent exposes only available fields", async () => {
  prepare("valid");
  const result = await call(vat, { ...vatInput, include_company: true });
  assert.equal(result.company_name, "Test GmbH");
  assert.equal(result.company_address, "Berlin, Germany");
  prepare("eori-missing-details");
  const hidden = await call(eori, { eori_number: "NL222222222", include_company: "true" });
  assert.equal(hidden.company_available, false);
  assert.equal(hidden.company_name, undefined);
});

test("Degraded, stale or missing source status requires review even for a negative result", async () => {
  for (const status of ["degraded", "unavailable", undefined, "future"]) {
    const { response } = fixture("invalid");
    response.body.meta.source_status = status;
    prepare(response);
    assert.equal((await call(vat, { vat_number: "DE000000000" })).outcome, "review");
  }
});

test("Cache provenance remains available to a live account", async () => {
  const { response } = fixture("valid");
  Object.assign(response.body.meta, { mode: null, cached: true, source: "vies", source_status: "cached", cached_at: response.body.data.requested_at });
  prepare(response);
  const result = await call(vat, vatInput, { ...account, apiKey: "avat_live_synthetic" });
  assert.equal(result.simulated, false);
  assert.equal(result.cached_at, response.body.meta.cached_at);
  assert.equal(result.outcome, "registered");
});

for (const id of ["batch-mixed", "batch-flags"]) {
  test(id + " preserves order, duplicates and per-row decisions", async () => {
    const { request } = fixture(id);
    const { vat_numbers, ...flags } = request.body;
    prepare(id);
    const result = await call(batch, { items: vat_numbers.map((vat_number) => ({ vat_number })), ...flags });
    verify(request);
    assert.deepEqual(result.results.map((row) => row.vat_number), vat_numbers);
    assert.deepEqual(result.results.map((row) => row.position), vat_numbers.map((_, index) => index + 1));
    assert.deepEqual(result.results.map((row) => row.outcome), id === "batch-mixed"
      ? ["registered", "unregistered", "pending", "registered"] : ["pending", "review"]);
    assert.equal(result.total, vat_numbers.length);
    assert.equal(result.pending, 1);
    assert.equal(result.simulated, true);
    assert.doesNotMatch(JSON.stringify(result), isPrivate);
  });
}

for (const [feature, input] of [[vat, {}], [vat, { vat_number: " \t" }], [vat, { vat_number: 1 }],
  [vat, { ...vatInput, fallback: "nope" }], [vat, { ...vatInput, include_company: "on" }],
  [vat, { ...vatInput, requester_vat_number: "foo@invalid" }], [vat, { vat_number: account.apiKey }],
  [vat, { vat_number: "DE1\n" + account.apiKey }], [eori, { eori_number: "X".repeat(1000) }],
  [batch, { items: [] }], [batch, { items: [{}, vatInput] }], [batch, { items: Array(51).fill(vatInput) }],
  [rate, { country_code: "NL/../DE" }], [delivery, { delivery_id: "bad" }]]) {
  test("Reject malformed " + feature + " input before dispatch", async () => {
    prepare();
    await assert.rejects(call(feature, input), (error) => !isPrivate.test(error.message));
    assert.equal(requests.length, 0);
  });
}

test("The country search accepts a lowercase code and returns a single percentage record", async () => {
  prepare("rate");
  const [row] = await call(rate, { country_code: " nl " });
  verify(fixture("rate").request);
  assert.equal(row.id, "NL");
  assert.equal(row.standard_rate, 21);
  assert.deepEqual(row.other_rates, [{ type: "reduced", rate: 9 }]);
});

for (const [id, feature, input] of [["unknown-rate", rate, { country_code: "ZZ" }],
  ["delivery-other-account", delivery, { delivery_id: deliveryId }]]) {
  test(id + " is a genuine search miss", async () => {
    prepare(id);
    assert.deepEqual(await call(feature, input), []);
  });
}

test("Rate trigger IDs identify new revisions and sort newest first", async () => {
  const { response } = fixture("rates");
  response.body.data[2].updated_at = "2026-03-01T10:00:00.000Z";
  prepare(response);
  const rows = await call(updates);
  assert.equal(rows[0].country_code, response.body.data[2].country_code);
  assert.equal(new Set(rows.map((item) => item.id)).size, rows.length);
  prepare(response);
  assert.deepEqual(await call(updates), rows);
  prepare(response);
  const filtered = await call(updates, { country_code: "nl" });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].country_code, "NL");
  response.body.data[2].updated_at = "2026-03-02T10:00:00.000Z";
  prepare(response);
  assert.notEqual((await call(updates))[0].id, rows[0].id);
});

test("Failed webhook polling emits distinct attempts without disclosing receiver data", async () => {
  const { response } = fixture("deliveries");
  const record = response.body.data.deliveries[0];
  Object.assign(record, { success: false, response_status: null, duration_ms: null, url: "https://secret.receiver.test?token=secret" });
  response.body.data.has_more = false;
  prepare(response);
  const result = await call(failures);
  verify({ path: "/v1/webhooks/deliveries?limit=50&status=failed" });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, deliveryId);
  assert.equal(result[0].success, false);
  assert.equal(result[0].response_status, null);
  assert.doesNotMatch(JSON.stringify(result), isPrivate);
  prepare("deliveries");
  assert.deepEqual(await call(failures), []);
});

test("The delivery dropdown and search cannot leak private request or response content", async () => {
  prepare("deliveries");
  const rows = await call(recent);
  verify({ path: "/v1/webhooks/deliveries?limit=50" });
  assert.equal(rows[0].id, deliveryId);
  assert.doesNotMatch(JSON.stringify(rows), isPrivate);
  const { response } = fixture("delivery");
  response.body.data.response_body = "secret receiver";
  prepare(response);
  const [row] = await call(delivery, { delivery_id: deliveryId });
  verify(fixture("delivery").request);
  assert.doesNotMatch(JSON.stringify(row), isPrivate);
  assert.equal(row.success, true);
  assert.equal(row.response_status, 200);
});

for (const id of ["auth", "burst", "quota", "quota-business", "batch-free", "hooks-free"]) {
  test(id + " uses a safe and actionable platform error", async () => {
    const { response } = fixture(id);
    response.body.error.message = account.apiKey + " secret receiver";
    prepare(response);
    await assert.rejects(call(vat, vatInput), (error) => {
      assert.doesNotMatch(error.message, isPrivate);
      if (id === "auth") assert.match(error.message, /reconnect/i);
      else if (id === "burst") assert.match(error.message, /burst/i);
      else if (id.startsWith("quota")) assert.match(error.message, /monthly/i);
      else assert.match(error.message, /plan/i);
      return true;
    });
    assert.equal(requests.length, 1);
  });
}

test("Transport errors are pending on checks and fail loudly on searches or account tests", async () => {
  for (const task of [vat, eori, batch]) {
    prepare(() => { throw new Error(account.apiKey); });
    const data = await call(task, { ...vatInput, eori_number: "NL111111111", items: [vatInput] });
    const row = task === batch ? data.results[0] : data;
    assert.equal(row.outcome, "pending");
    assert.equal(row.valid, null);
    assert.equal(row.error_code, "network_error");
    assert.doesNotMatch(JSON.stringify(data), isPrivate);
    assert.equal(requests.length, 1);
  }
  for (const task of [rate, delivery, "auth", updates, failures]) {
    prepare("unavailable");
    await assert.rejects(call(task, { country_code: "NL", delivery_id: deliveryId }));
    assert.equal(requests.length, 1);
  }
});

test("No injected origin, HTTP redirect or task field can route a secret elsewhere", async () => {
  process.env.AVATCADO_BASE_URL = "https://untrusted.example.test";
  try {
    prepare({ status: 302, headers: { location: process.env.AVATCADO_BASE_URL }, body: {} });
    await assert.rejects(call(vat, { ...vatInput, baseUrl: process.env.AVATCADO_BASE_URL, apiKey: "other" }));
    verify(fixture("valid").request);
  } finally {
    delete process.env.AVATCADO_BASE_URL;
  }
});

test("Static samples only advertise fields present on routine successful responses", async () => {
  for (const [route, fixtureId, input] of [[vat, "valid", vatInput], [eori, "eori-eu", { eori_number: "NL111111111" }],
    [batch, "batch-mixed", { items: mixedItems() }]]) {
    prepare(fixtureId);
    const result = await call(route, input);
    const sample = app.creates[route.split(".")[1]].operation.sample;
    for (const key of Object.keys(sample)) assert.ok(Object.hasOwn(result, key), route + " sample key " + key);
  }
});

test("An auth or permission failure always takes precedence over a malformed-number code", async () => {
  const { response } = fixture("auth");
  response.body.error.code = "invalid_vat_format";
  prepare(response);
  await assert.rejects(call(vat, vatInput), /reconnect/i);
});

test("A gateway failure with a non-JSON body is pending and never a completed answer", async () => {
  prepare(() => new Response("<html>No response</html>", { status: 503 }));
  const result = await call(vat, vatInput);
  assert.equal(result.outcome, "pending");
  assert.equal(result.valid, null);
  assert.equal(requests.length, 1);
});

test("An inconsistent response cannot hide a test key or populate unexpected output fields", async () => {
  const { response } = fixture("valid");
  Object.assign(response.body.data, { eori_number: "NL111111111", private_field: "secret receiver" });
  delete response.body.meta.mode;
  prepare(response);
  const result = await call(vat, vatInput, { ...account, apiKey: "avat_live_synthetic" });
  assert.equal(result.vat_number, vatInput.vat_number);
  assert.ok(result.simulated);
  assert.equal(result.eori_number, undefined);
  assert.doesNotMatch(JSON.stringify(result), isPrivate);
});

test("A short batch cannot be joined to the wrong spreadsheet rows", async () => {
  prepare("batch-mixed");
  await assert.rejects(call(batch, { items: [vatInput] }), /rows/);
});

test("A 50-row batch fits in one call", async () => {
  const { response } = fixture("batch-mixed");
  response.body.data.results = Array(50).fill(response.body.data.results[0]);
  response.body.data.summary = { total: 50, succeeded: 50, failed: 0 };
  prepare(response);
  const result = await call(batch, { items: Array(50).fill(vatInput), cache: false });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.cache, false);
  assert.equal(result.total, 50);
  assert.equal(result.registered, 50);
});

test("Unknown per-item failures are reviewable and never echo upstream messages", async () => {
  const { response } = fixture("batch-mixed");
  Object.assign(response.body.data.results[2].error, { code: account.apiKey, message: account.apiKey });
  prepare(response);
  const result = await call(batch, { items: mixedItems() });
  assert.equal(result.results[2].outcome, "review");
  assert.equal(result.results[2].error_code, "unknown_error");
  assert.doesNotMatch(JSON.stringify(result), isPrivate);
});

test("A recent poll cannot lose its stable IDs when upstream returns extra fields", async () => {
  const { response } = fixture("rates");
  const extra = "secret receiver";
  response.body.data[0].other_rates = [{ type: "reduced", rate: 9, other_private: extra }];
  response.body.data[0].internal = extra;
  prepare(response);
  const rows = await call(updates);
  assert.doesNotMatch(JSON.stringify(rows), isPrivate);
});

test("Echoed credentials in otherwise successful data fail closed", async () => {
  for (const [id, which, input] of [["valid", vat, vatInput], ["delivery", delivery, { delivery_id: deliveryId }]]) {
    const { response } = fixture(id);
    if (id === "valid") response.body.meta.request_id = account.apiKey;
    else response.body.data.event_type = "event " + account.apiKey;
    prepare(response);
    await assert.rejects(call(which, input), (error) => !isPrivate.test(error.message));
  }
});

test("A long burst delay must never be shortened into an automatic retry", async () => {
  const { response } = fixture("burst");
  response.headers["retry-after"] = "3600";
  prepare(response);
  await assert.rejects(call(vat, vatInput), (error) => {
    assert.match(error.message, /burst/i);
    assert.doesNotMatch(error.message, /"delay"/);
    return true;
  });
});

test("An explicit burst refusal without a delay has a bounded default wait", async () => {
  const { response } = fixture("burst");
  delete response.headers["retry-after"];
  prepare(response);
  await assert.rejects(call(vat, vatInput), (error) => {
    assert.match(error.message, /"delay":5/);
    return true;
  });
});

test("A batch with simulated rows can never be presented as live", async () => {
  const { response } = fixture("batch-mixed");
  delete response.body.meta.mode;
  prepare(response);
  const input = { items: mixedItems(), include_company: true };
  const result = await call(batch, input, { ...account, apiKey: "avat_live_synthetic" });
  assert.equal(result.simulated, true);
  assert.equal(result.results[0].company_name, "Test GmbH");
});

test("A server outage takes precedence over a contradictory format code", async () => {
  const { response } = fixture("unavailable");
  response.body.error.code = "invalid_vat_format";
  prepare(response);
  const result = await call(vat, vatInput);
  assert.equal(result.outcome, "pending");
  assert.equal(result.valid, null);
});

test("No missing delivery ID or arbitrary endpoint can be used as a path", async () => {
  for (const delivery_id of [undefined, "", "https://example.test", "abc/def"]) {
    prepare();
    await assert.rejects(call(delivery, { delivery_id }));
    assert.equal(requests.length, 0);
  }
});

test("Unparseable successful responses never emit a negative answer", async () => {
  const { response } = fixture("valid");
  response.body.data.valid = "false";
  prepare(response);
  const result = await call(vat, vatInput);
  assert.equal(result.outcome, "review");
  assert.equal(result.valid, null);
});

const live = { ...account, apiKey: "avat_live_synthetic" };
const secondId = "00000000-0000-4000-8000-000000000002";

for (const [label, feature, input, id, modify] of [
  ["unexpected VAT", vat, vatInput, "invalid", () => {}],
  ["unexpected country", vat, { ...vatInput, include_company: true }, "valid", data => { data.country_code = "FR"; }],
  ["unexpected EORI", eori, { eori_number: "NL000000000" }, "eori-eu", () => {}],
  ["permuted rows", batch, { items: mixedItems() }, "batch-mixed", data => { data.results.reverse(); }],
  ["mismatched error", batch, { items: mixedItems() }, "batch-mixed", data => { data.results[2].error.vat_number = "DE123"; }],
  ["contradictory error", batch, { items: mixedItems() }, "batch-mixed", data => { data.results[2].meta.vat_number = "DE123"; }],
  ["unexpected rate", rate, { country_code: "DE" }, "rate", () => {}],
  ["unexpected delivery", delivery, { delivery_id: secondId }, "delivery", () => {}],
  ["bad event timestamp", delivery, { delivery_id: deliveryId }, "delivery", data => { data.created_at = "secret receiver"; }],
  ["missing event ID", recent, {}, "deliveries", data => { data.deliveries[0].id = "bad-id"; }],
  ["contradictory status", recent, {}, "deliveries", data => { data.deliveries[0].response_status = 500; }],
  ["duplicate rate", updates, {}, "rates", data => { data[1] = data[0]; }],
  ["invalid rate timestamp", updates, {}, "rates", data => { data[1].updated_at = "bad"; }],
]) {
  test("Reject inconsistent data and withhold the payload for " + label, async () => {
    const { response } = fixture(id);
    modify(response.body.data);
    prepare(response);
    await assert.rejects(call(feature, input), (error) => {
      assert.doesNotMatch(error.message, isPrivate);
      assert.match(error.message, /inconsistent/i);
      return true;
    });
    assert.equal(requests.length, 1);
  });
}

for (const [label, credential, changes, simulated] of [
  ["unlabelled test", account, { mode: null }, true],
  ["live key with test answer", live, {}, true],
  ["wrong live source", live, { mode: null, source: "hmrc" }, false],
  ["test key with primary source", account, { source: "vies" }, true],
  ["missing cache date", live, { mode: null, source: "vies", cached: true, source_status: "cached" }, false],
  ["bad cache date", live, { mode: null, source: "vies", cached: true, source_status: "cached", cached_at: "invalid" }, false],
  ["unexpected cache date", account, { cached_at: "2026-01-15T12:00:00Z" }, true],
]) {
  test("Route a negative to review for " + label, async () => {
    const { response } = fixture("invalid");
    Object.assign(response.body.meta, changes);
    prepare(response);
    const row = await call(vat, { vat_number: response.body.data.vat_number }, credential);
    assert.equal(row.outcome, "review");
    assert.equal(row.simulated, simulated);
  });
}

for (const [feature, original, normalized, source] of [
  [vat, "che-123.456.789 MWST", "CH123456789", "bfs"],
  [vat, "LI123456789", "CH123456789", "bfs"],
  [vat, "ABN 51824753556", "AU51824753556", "abr"],
  [vat, "NO123456789 MVA", "NO123456789", "brreg"],
  [vat, "GB123456789", "GB123456789", "hmrc"],
  [vat, "DE 111.111.111", "DE111111111", "vies"],
  [eori, "EL123456789", "GR123456789", "ec_eos"],
  [eori, "gb 111111111111", "GB111111111111", "hmrc"],
]) {
  test("Match normalized " + feature + " input for " + original, async () => {
    const { response } = fixture(feature === vat ? "valid" : "eori-eu");
    const { data, meta } = response.body;
    const field = feature === vat ? "vat_number" : "eori_number";
    data[field] = normalized;
    data.country_code = normalized.slice(0, 2);
    Object.assign(meta, { mode: null, source });
    prepare(response);
    const row = await call(feature, { [field]: original }, live);
    assert.equal(row.outcome, "registered");
    assert.equal(row.simulated, false);
    assert.equal(row[field], normalized);
  });
}

test("Respect caller and requester cache settings before using a cached result", async () => {
  const { response } = fixture("valid");
  Object.assign(response.body.meta, { mode: null, source: "vies", cached: true, source_status: "cached",
    cached_at: response.body.data.requested_at });
  const requester = { requester_vat_number: "NL111111111B01" };
  for (const [options, outcome] of [[{ cache: false }, "review"], [requester, "review"], [{ ...requester, cache: true }, "registered"]]) {
    prepare(response);
    assert.equal((await call(vat, { ...vatInput, ...options }, live)).outcome, outcome);
  }
});

test("Every line item retains simulation status when processed in a loop", async () => {
  prepare("batch-mixed");
  const { results } = await call(batch, { items: mixedItems() });
  assert.ok(results.every(row => row.simulated === true));
  const output = app.creates.validate_vat_batch.operation.outputFields.find(field => field.key === "results");
  assert.ok(output.children.some(field => field.key === "simulated" && field.type === "boolean"));
});

test("A mismatch between validation type and error code cannot mislabel the input", async () => {
  prepare("eori-malformed");
  await assert.rejects(call(vat, vatInput), /mapped fields/i);
  const { response } = fixture("malformed");
  response.status = 400;
  prepare(response);
  await assert.rejects(call(vat, vatInput), /mapped fields/i);
});

for (const [label, change] of [
  ["top-level code", response => { response.body = response.body.error; }],
  ["no request ID", response => { delete response.body.meta; }],
  ["empty message", response => { response.body.error.message = "  "; }],
  ["mixed success", response => { response.body.data = {}; }],
  ["unparseable retry delay", response => { response.headers["retry-after"] = "900.5"; }],
]) {
  test("An ambiguous 429 cannot schedule a retry for " + label, async () => {
    const { response } = fixture("burst");
    change(response);
    prepare(response);
    await assert.rejects(call(batch, { items: [vatInput] }), (error) => {
      assert.doesNotMatch(error.message, /"delay"|monthly|ThrottledError/i);
      assert.doesNotMatch(error.message, isPrivate);
      return true;
    });
    assert.equal(requests.length, 1);
  });
}

function failedPage(id, more = false) {
  const { response } = fixture("deliveries");
  response.body.data.has_more = more;
  Object.assign(response.body.data.deliveries[0], { id, success: false, response_status: 503 });
  return response;
}

test("The polling trigger reads at most two pages newest first and never follows a third", async () => {
  const latest = failedPage(deliveryId, true);
  latest.body.data.deliveries[0].created_at = "2026-03-01T10:00:00.000Z";
  prepare([latest, failedPage(secondId, true)]);
  const rows = await call(failures);
  assert.deepEqual(rows.map(row => row.id), [deliveryId, secondId]);
  assert.deepEqual(requests.map(request => request.path), [
    "/v1/webhooks/deliveries?limit=50&status=failed",
    "/v1/webhooks/deliveries?limit=50&cursor=" + deliveryId + "&status=failed",
  ]);
  assert.doesNotMatch(JSON.stringify(rows), isPrivate);
  assert.equal(app.triggers.failed_webhook_delivery.operation.canPaginate, undefined);
});

test("A failed or repeating second page cannot produce a partial successful poll", async () => {
  for (const next of [failedPage(deliveryId, true), "auth", "unavailable"]) {
    prepare([failedPage(deliveryId, true), next]);
    await assert.rejects(call(failures));
    assert.equal(requests.length, 2);
  }
  const empty = failedPage(deliveryId, true);
  empty.body.data.deliveries = [];
  prepare(empty);
  await assert.rejects(call(failures), /inconsistent/i);
  assert.equal(requests.length, 1);
});

test("Load more in the editor uses Zapier's cursor and stops at the last delivery", async () => {
  assert.equal(app.triggers.recent_delivery.operation.canPaginate, true);
  let pageToken;
  const cursor = { get: async () => pageToken, set: async value => { pageToken = value; } };
  prepare(failedPage(deliveryId, true));
  assert.equal((await deliveryOptions(0, cursor))[0].id, deliveryId);
  assert.doesNotMatch(pageToken, isPrivate);
  prepare(failedPage(secondId));
  assert.equal((await deliveryOptions(1, cursor))[0].id, secondId);
  verify({ path: "/v1/webhooks/deliveries?limit=50&cursor=" + deliveryId });
  prepare();
  assert.deepEqual(await deliveryOptions(2, cursor), []);
  assert.equal(requests.length, 0);
});

test("Expired, forged or out-of-sequence editor cursors cannot replay the first page", async () => {
  for (const token of [null, "https://example.test/private", "invalid", JSON.stringify({ page: 5, cursor: deliveryId })]) {
    prepare();
    await assert.rejects(deliveryOptions(1, { get: async () => token }), /reload/i);
    assert.equal(requests.length, 0);
  }
});

test("Bad delivery IDs are local input errors", async () => {
  prepare();
  await assert.rejects(call(delivery, { delivery_id: "bad" }), /delivery UUID/i);
  assert.equal(requests.length, 0);
});

test("An invalid requester or foreign identifier cannot mark every registration malformed", async () => {
  for (const [action, input] of [[vat, vatInput], [batch, { items: mixedItems() }]]) {
    prepare("malformed");
    await assert.rejects(call(action, input), /mapped fields|inconsistent/i);
    assert.equal(requests.length, 1);
  }
  const { response } = fixture("malformed");
  delete response.body.error.vat_number;
  response.body.error.requester_vat_number = "DE123";
  prepare(response);
  await assert.rejects(call(vat, { ...vatInput, requester_vat_number: "DE123" }), /mapped fields/i);
});

test("An unreadable 429 response never asks Zapier to repeat work", async () => {
  prepare(() => new Response("secret receiver", { status: 429 }));
  await assert.rejects(call(vat, vatInput), error => {
    assert.doesNotMatch(error.message, /"delay"|monthly|ThrottledError|secret receiver/i);
    return true;
  });
  assert.equal(requests.length, 1);
});

test("The delivery editor refuses the same cursor twice", async () => {
  const cursor = { get: async () => JSON.stringify({ page: 1, cursor: deliveryId }) };
  prepare(failedPage(deliveryId, true));
  await assert.rejects(deliveryOptions(1, cursor), /inconsistent/i);
  assert.equal(requests.length, 1);
});

test("An unknown country cannot be promoted just because a reply names a European source", async () => {
  const { response } = fixture("valid");
  Object.assign(response.body.meta, { mode: null, source: "vies" });
  Object.assign(response.body.data, { country_code: "ZZ", vat_number: "ZZ111111111" });
  prepare(response);
  const result = await call(vat, { vat_number: "ZZ111111111" }, live);
  assert.equal(result.outcome, "review");
});
