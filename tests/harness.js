"use strict";

const assert = require("node:assert/strict");
process.env.NODE_ENV = "test";
const { createAppTester } = require("zapier-platform-core");
const { cases } = require("./fixtures/contract-v1.json");

// No fallback to a network transport, even on an unexpected call.
const original = globalThis.fetch;
let responses = [];
const requests = [];
globalThis.fetch = async (url, init) => {
  const request = new URL(url);
  requests.push({
    origin: request.origin,
    path: request.pathname + request.search,
    method: init.method,
    headers: new Headers(init.headers),
    body: init.body === undefined ? undefined : JSON.parse(init.body),
    redirect: init.redirect,
    signal: init.signal,
  });
  const reply = responses.shift();
  if (!reply) throw new Error("Unplanned request");
  if (typeof reply === "function") return reply();
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: reply.headers });
};

const app = require("../index.js");
const tester = createAppTester(app);
const account = { apiKey: "avat_test_sdk_fixture", accountLabel: "Finance NL" };
const fixture = (id) => structuredClone(cases.find((entry) => entry.id === id));
function prepare(reply) {
  requests.length = 0;
  responses = (Array.isArray(reply) ? reply : [reply]).map(value =>
    typeof value === "string" ? fixture(value).response : value);
}
function restore() {
  globalThis.fetch = original;
}
function call(where, inputData = {}, authData = account, meta = {}) {
  const fn = where === "auth" ? app.authentication.test : app[where.split(".")[0]][where.split(".")[1]].operation.perform;
  return tester(fn, { authData: { ...authData }, inputData, meta });
}
// Exercise pagination with Zapier's real task middleware and a local replacement for cursor RPC.
function deliveryOptions(page, cursor) {
  const operation = app.triggers.recent_delivery.operation;
  return tester((z, bundle) => operation.perform({ ...z, cursor }, bundle), {
    authData: { ...account }, inputData: {}, meta: { page, isFillingDynamicDropdown: true },
  });
}
function verify(request, credential = account.apiKey) {
  assert.equal(requests.length, 1, "Each step should make one attempt");
  const [sent] = requests;
  assert.equal(sent.origin, "https://api.avatcado.com");
  assert.equal(sent.path, request.path);
  assert.equal(sent.method, request.method ?? "GET");
  assert.equal(sent.redirect, "manual");
  assert.ok(sent.signal instanceof AbortSignal);
  assert.equal(sent.headers.get("authorization"), "Bearer " + credential);
  assert.deepEqual(sent.body, request.body);
}
module.exports = { app, account, fixture, prepare, restore, call, deliveryOptions, verify, requests };
