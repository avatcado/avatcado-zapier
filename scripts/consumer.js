"use strict";

// Copy beside the extracted build ZIP and contract-v1.json. This test harness
// never ships in either ZIP. Its only optional peer is an isolated local broker.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { Avatcado, verifyWebhook } = require("@avatcado/node");

const account = { apiKey: "avat_test_sdk_fixture", accountLabel: "Example" };
const fixture = JSON.parse(readFileSync("contract-v1.json", "utf8"));
const { cases } = fixture;
const origin = "https://api.avatcado.com";
const nativeFetch = globalThis.fetch;
const observed = new Map();

function gateway(args) {
  if (!args.length) return null;
  assert.deepEqual(args, ["--gateway"]);
  const url = process.env.AVATCADO_BASE_URL;
  assert.match(url, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
  assert.ok(Number(new URL(url).port) > 0);
  return url;
}

function checkRequest(url, options, expected, withId) {
  const headers = new Headers(options.headers);
  assert.equal(headers.get("authorization"), "Bearer " + account.apiKey);
  assert.equal(url, origin + expected.path);
  assert.equal(options.method, expected.method);
  assert.equal(options.redirect, "manual");
  for (const [key, value] of Object.entries(expected.headers)) {
    if (withId || key !== "x-request-id") assert.equal(headers.get(key), value);
  }
  assert.deepEqual(options.body ? JSON.parse(options.body) : undefined, expected.body);
}

function synthetic(response) {
  return new Response(JSON.stringify(response.body), { status: response.status, headers: response.headers });
}

function transport(broker) {
  const remaining = new Map(cases.map((entry) => [entry.request.headers["x-request-id"], entry]));
  assert.equal(remaining.size, 53);
  return async (url, options) => {
    const key = new Headers(options.headers).get("x-request-id");
    const entry = remaining.get(key);
    assert.ok(entry);
    checkRequest(url, options, entry.request, true);
    remaining.delete(key);
    const reply = broker
      ? await nativeFetch(broker + entry.request.path, { ...options, redirect: "error" })
      : synthetic(entry.response);
    assert.equal(reply.status, entry.response.status);
    const body = await reply.clone().json();
    assert.deepEqual(body, entry.response.body);
    for (const [name, value] of Object.entries(entry.response.headers)) assert.equal(reply.headers.get(name), value);
    observed.set(entry.id, { status: reply.status, headers: Object.fromEntries(reply.headers), body });
    return reply;
  };
}

const camel = (key) => key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

function invoke(api, { request, operation }) {
  const url = new URL(request.path, origin);
  const parts = url.pathname.split("/");
  const args = { requestId: request.headers["x-request-id"] };
  for (const [key, value] of [...url.searchParams, ...Object.entries(request.body ?? {})]) {
    args[camel(key)] = ["true", "false"].includes(value) ? value === "true" : key === "limit" ? Number(value) : value;
  }
  switch (operation) {
    case "validateVatNumber": return api.vat.validate(args);
    case "validateEoriNumber": return api.eori.validate(args);
    case "batchValidateVatNumbers": return api.vat.validateBatch(args);
    case "getVatRateByCountry": return api.rates.get(parts[3], args);
    case "listVatRates": return api.rates.list(args);
    case "getWebhookDelivery": return api.webhooks.getDelivery(parts[4], args);
    case "listWebhookDeliveries": return api.webhooks.listDeliveries(args);

    // SDK-only contract coverage. The app deliberately exposes none of these methods.
    case "asyncValidateVatNumber": return api.vat.validateAsync(args);
    case "asyncBatchValidateVatNumbers": return api.vat.validateBatchAsync(args);
    case "getWebhookConfig": return api.webhooks.getConfig(args);
    case "putWebhookConfig":
      assert.equal(args.url, "https://webhooks.example.test/receive");
      return api.webhooks.setConfig(args);
    case "deleteWebhookConfig": return api.webhooks.deleteConfig(args);
    case "testWebhook": return api.webhooks.test(args);
    case "replayWebhookDelivery": return api.webhooks.replayDelivery(parts[4], args);
    default: throw new Error("Missing contract operation.");
  }
}

function inspect(value, wire) {
  if (Array.isArray(wire)) {
    assert.equal(value.length, wire.length);
    wire.forEach((item, index) => inspect(value[index], item));
  } else if (wire !== null && typeof wire === "object") {
    for (const [key, item] of Object.entries(wire)) {
      if (["request_payload", "request_headers"].includes(key)) assert.deepEqual(value[camel(key)], item);
      else inspect(value[camel(key)], item);
    }
  } else assert.equal(value, wire);
}

async function callbacks(broker) {
  const expected = cases.flatMap((entry) => entry.callbacks ?? []);
  assert.equal(expected.length, 5);
  let events = expected;
  if (broker) {
    const res = await nativeFetch(broker + "/__sdk/callbacks", {
      headers: { authorization: "Bearer " + account.apiKey }, redirect: "error", signal: AbortSignal.timeout(15000),
    });
    assert.equal(res.status, 200);
    events = await res.json();
    assert.deepEqual(events, expected);
  }
  for (const { body, headers } of events) {
    const input = {
      headers, body: Buffer.from(body), secret: fixture.webhook_secret, now: Number(headers["x-avatcado-timestamp"]),
    };
    const result = verifyWebhook(input);
    assert.equal(result.error, null);
    inspect(result.data, JSON.parse(body));
    assert.equal(verifyWebhook({ ...input, body: Buffer.from(body + " ") }).data, null);
    assert.equal(verifyWebhook({ ...input, now: input.now + 301 }).data, null);
  }
}

const nativeSteps = {
  validateVatNumber: "creates.validate_vat",
  validateEoriNumber: "creates.validate_eori",
  batchValidateVatNumbers: "creates.validate_vat_batch",
  listVatRates: "triggers.vat_rate_updated",
  getVatRateByCountry: "searches.find_vat_rate",
  getWebhookDelivery: "searches.find_webhook_delivery",
};

async function runStep(handler, entry) {
  const { request, operation } = entry;
  const name = nativeSteps[operation];
  const reply = observed.get(entry.id);
  const { data, error, meta } = reply.body;
  const url = new URL(request.path, origin);
  const inputData = Object.fromEntries(url.searchParams);
  if (operation === "getVatRateByCountry") inputData.country_code = url.pathname.split("/").at(-1);
  if (operation === "getWebhookDelivery") inputData.delivery_id = url.pathname.split("/").at(-1);
  if (operation === "batchValidateVatNumbers") {
    const { vat_numbers, ...opts } = request.body;
    Object.assign(inputData, opts, { items: vat_numbers.map((vat_number) => ({ vat_number })) });
  }
  let calls = 0;
  globalThis.fetch = async (target, options) => {
    checkRequest(target, options, request, false);
    calls++;
    return synthetic(reply);
  };
  const task = handler({
    command: "execute", method: name + ".operation.perform", calledFromCli: true, calledFromCliInvoke: true,
    bundle: { inputData, authData: { ...account }, meta: {} },
  });
  const denied = { 401: /reconnect/i, 403: /plan/i, 429: /burst|monthly/i }[reply.status];
  if (denied) {
    await assert.rejects(task, denied);
  } else {
    const { results, status } = await task;
    assert.equal(status, "SUCCESS");
    assert.doesNotMatch(JSON.stringify(results), /avat_test_|whsec_|https?:|request_payload|sha256=|response_body|Test GmbH|Berlin, Germany/i);
    if (reply.status === 404) assert.deepEqual(results, []);
    else if (operation === "listVatRates") assert.equal(results.length, data.length);
    else if (operation === "getVatRateByCountry") assert.equal(results[0].standard_rate, data.standard_rate);
    else if (operation === "getWebhookDelivery") assert.equal(results[0].id, data.id);
    else {
      assert.equal(results.request_id, meta.request_id);
      assert.equal(results.simulated, true);
      if (error) {
        assert.equal(results.outcome, reply.status === 422 ? "malformed" : "pending");
        assert.equal(results.error_code, error.code);
        assert.equal(results.valid, null);
      } else if (operation === "batchValidateVatNumbers") {
        assert.equal(results.total, data.summary.total);
        assert.deepEqual(results.results.map((row) => row.valid), data.results.map((row) => row.data?.valid ?? null));
      } else {
        assert.equal(results.valid, data.valid);
        assert.equal(results.source_status, meta.source_status);
        assert.equal(results.outcome, ["live", "cached"].includes(meta.source_status)
          ? (data.valid ? "registered" : "unregistered") : "review");
      }
    }
  }
  assert.equal(calls, 1);
}

async function main() {
  const broker = gateway(process.argv.slice(2));
  assert.equal(fixture.version, 1);
  assert.equal(cases.length, 53);
  assert.equal(new Set(cases.map((entry) => entry.operation)).size, 14);
  globalThis.fetch = async () => { throw new Error("Unexpected request."); };
  const api = new Avatcado({
    apiKey: account.apiKey, baseUrl: origin, timeout: 240000, maxRetries: 0, fetch: transport(broker),
  });
  await Promise.all(cases.map(async (entry) => {
    const { data, error } = await invoke(api, entry);
    const { status, body } = entry.response;
    if (body.error) {
      const { message, ...context } = body.error;
      assert.equal(data, null);
      assert.equal(error.statusCode, status);
      assert.equal(error.requestId, body.meta.request_id);
      inspect(error, context);
    } else {
      assert.equal(error, null);
      inspect(data, body);
    }
  }));
  assert.equal(observed.size, 53);
  await callbacks(broker);
  // Reuse captured broker replies, keeping the platform's per-step budget separate
  // from the time needed to collect the entire matrix. No duplicate requests.
  const { handler } = require("./zapierwrapper.js");
  const steps = cases.filter((entry) => Object.hasOwn(nativeSteps, entry.operation));
  assert.equal(steps.length, 34);
  for (const entry of steps) await runStep(handler, entry);
  console.log("Verified 53 SDK cases, 5 signed callbacks and 34 packaged Zapier executions" + (broker ? " via loopback." : " offline."));
}

main().catch(() => {
  console.error("Installed consumer failed. Check the ZIP, fixture version and optional loopback broker.");
  process.exitCode = 1;
});
