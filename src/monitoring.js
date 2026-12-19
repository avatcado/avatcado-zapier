"use strict";

const { defineSearch, defineTrigger } = require("zapier-platform-core");
const { connection, inputError, requireMatch, timestamp, unwrap } = require("./connection");
const { field, required } = require("./fields");

const id = field("id", "ID", "string", { primary: true });
const code = field("country_code", "Country Code");
const rateFields = [
  id, code, field("country_name", "Country"), field("currency", "Currency"),
  field("standard_rate", "Standard Rate (%)", "number"),
  { key: "other_rates", label: "Other Rates", children: [field("rate", "Rate (%)", "number"), field("type", "Rate Type")] },
  field("updated_at", "Updated At", "datetime"),
];
const rateSample = {
  id: "NL", country_code: "NL", country_name: "Netherlands", currency: "EUR", standard_rate: 21,
  other_rates: [{ rate: 9, type: "reduced" }], updated_at: "2026-01-15T12:00:00.000Z",
};
const deliveryFields = [
  id, field("event_type", "Event Type"), field("success", "Delivered", "boolean"),
  field("response_status", "HTTP Status", "integer"), field("duration_ms", "Duration in Milliseconds", "integer"),
  field("attempt_number", "Attempt Number", "integer"), field("created_at", "Created At", "datetime"),
  field("label", "Delivery"),
];
const deliverySample = {
  id: "00000000-0000-4000-8000-000000000001", event_type: "test", success: false,
  response_status: 503, duration_ms: 750, attempt_number: 1, created_at: "2026-01-15T12:00:00.000Z",
  label: "test (2026-01-15T12:00:00.000Z, attempt 1)",
};

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function country(z, value) {
  if (typeof value !== "string" || !/^[a-z]{2}$/i.test(value.trim())) {
    inputError(z, "Enter a two-letter country code such as NL.");
  }
  return value.trim().toUpperCase();
}

function rate(z, row, revision) {
  requireMatch(z, /^[A-Z]{2}$/.test(row.countryCode) && /^[A-Z]{3}$/.test(row.currency) &&
    timestamp(row.updatedAt) && row.standardRate >= 0 && row.otherRates.every(item => item.rate >= 0));
  return {
    id: revision ? row.countryCode + ":" + row.updatedAt : row.countryCode,
    country_code: row.countryCode,
    country_name: row.countryName,
    currency: row.currency,
    standard_rate: row.standardRate,
    other_rates: row.otherRates.map(({ type, rate }) => ({ type, rate })),
    updated_at: row.updatedAt,
  };
}

// Never spread a delivery. Even a failed webhook can have a private signed body.
function summary(z, row) {
  const success = row.responseStatus !== null && row.responseStatus >= 200 && row.responseStatus < 300;
  requireMatch(z, uuid.test(row.id) && timestamp(row.createdAt) && success === row.success &&
    /^[a-z][a-z._]{0,79}$/.test(row.eventType));
  return {
    id: row.id,
    event_type: row.eventType,
    success: row.success,
    response_status: row.responseStatus,
    duration_ms: row.durationMs,
    attempt_number: row.attemptNumber,
    created_at: row.createdAt,
    label: row.eventType + " (" + row.createdAt + ", attempt " + row.attemptNumber + ")",
  };
}

function searchResult(z, result, select) {
  if (result.error?.statusCode === 404 && result.error.code === "not_found") return [];
  return [select(unwrap(z, result))];
}

const searches = {
  find_vat_rate: defineSearch({
    key: "find_vat_rate", noun: "Tax Rate",
    display: { label: "Find VAT or GST Rate", description: "Finds the standard and additional tax rates for a country." },
    operation: {
      inputFields: [{ ...code, required: true, dynamic: "vat_rate_updated.country_code.country_name" }],
      outputFields: rateFields, sample: rateSample,
      perform: async (z, bundle) => {
        const { api } = connection(z, bundle);
        const expected = country(z, bundle.inputData.country_code);
        return searchResult(z, await api.rates.get(expected), row => {
          requireMatch(z, row.countryCode === expected);
          return rate(z, row, false);
        });
      },
    },
  }),
  find_webhook_delivery: defineSearch({
    key: "find_webhook_delivery", noun: "Webhook Delivery",
    display: { label: "Find Webhook Delivery", description: "Finds the status and timing of a webhook delivery by ID." },
    operation: {
      inputFields: [{
        ...required("delivery_id", "Delivery ID", "Choose a recent attempt or map a delivery UUID. Requires webhook access."),
        dynamic: "recent_delivery.id.label",
      }],
      outputFields: deliveryFields, sample: deliverySample,
      perform: async (z, bundle) => {
        const { api } = connection(z, bundle);
        const expected = bundle.inputData.delivery_id;
        if (typeof expected !== "string" || !uuid.test(expected)) {
          inputError(z, "Choose an attempt or provide the complete delivery UUID.");
        }
        return searchResult(z, await api.webhooks.getDelivery(expected), row => {
          requireMatch(z, row.id.toLowerCase() === expected.toLowerCase());
          return summary(z, row);
        });
      },
    },
  }),
};

async function deliveryPage(z, api, cursor, seen, options = {}) {
  const page = unwrap(z, await api.webhooks.listDeliveries({ cursor, limit: 50, ...options }));
  requireMatch(z, page.deliveries.length <= 50 && (!page.hasMore || page.deliveries.length > 0));
  const rows = page.deliveries.map(row => {
    const id = row.id.toLowerCase();
    requireMatch(z, !seen.has(id) && id !== cursor?.toLowerCase());
    seen.add(id);
    return summary(z, row);
  });
  return { rows, next: page.hasMore ? rows.at(-1).id : null };
}

// Polling is newest first. Bound both API usage and the total duration across pages.
async function failures(z, bundle) {
  const { api } = connection(z, bundle);
  const deadline = performance.now() + 15000;
  const seen = new Set();
  const results = [];
  let cursor;
  for (let page = 0; page < 2; page++) {
    const totalTimeout = Math.floor(deadline - performance.now());
    if (totalTimeout < 1) {
      throw new z.errors.Error("The delivery poll timed out. Check delivery history.", "poll_timeout", 503);
    }
    const { rows, next } = await deliveryPage(z, api, cursor, seen, { status: "failed", totalTimeout });
    results.push(...rows.filter(row => !row.success));
    if (!next) break;
    cursor = next;
  }
  return results.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id));
}

// Zapier asks for editor pages by index. Only store the next index and opaque delivery ID.
async function recent(z, bundle) {
  const { api } = connection(z, bundle);
  const index = bundle.meta.page ?? 0;
  let cursor;
  if (index !== 0) {
    const token = await z.cursor.get();
    let state;
    try { state = JSON.parse(token); } catch { state = null; }
    if (!Number.isSafeInteger(index) || index < 0 || state?.page !== index ||
        (state.cursor !== null && (typeof state.cursor !== "string" || !uuid.test(state.cursor)))) {
      inputError(z, "Reload the delivery dropdown to start again.");
    }
    if (state.cursor === null) return [];
    cursor = state.cursor;
  }
  const { rows, next } = await deliveryPage(z, api, cursor, new Set());
  if (bundle.meta.isFillingDynamicDropdown) await z.cursor.set(JSON.stringify({ page: index + 1, cursor: next }));
  return rows;
}

const triggers = {
  vat_rate_updated: defineTrigger({
    key: "vat_rate_updated", noun: "Tax Rate",
    display: { label: "Updated VAT or GST Rate", description: "Triggers when a country’s VAT or GST rate record is updated." },
    operation: {
      type: "polling",
      inputFields: [{ ...code, helpText: "Enter a two-letter code such as NL or leave blank for all countries." }],
      outputFields: rateFields, sample: { ...rateSample, id: "NL:" + rateSample.updated_at },
      perform: async (z, bundle) => {
        const { api } = connection(z, bundle);
        const value = bundle.inputData.country_code;
        const filter = value == null || value === "" ? null : country(z, value);
        const result = await api.rates.list();
        const rows = unwrap(z, result);
        requireMatch(z, result.data.meta.count === rows.length && new Set(rows.map(row => row.countryCode)).size === rows.length);
        return rows.filter((row) => !filter || row.countryCode === filter)
          .map((row) => rate(z, row, true))
          .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || a.id.localeCompare(b.id));
      },
    },
  }),
  failed_webhook_delivery: defineTrigger({
    key: "failed_webhook_delivery", noun: "Webhook Delivery",
    display: { label: "Failed Webhook Delivery", description: "Triggers when an Avatcado webhook delivery attempt fails." },
    operation: {
      type: "polling", perform: failures, sample: deliverySample, outputFields: deliveryFields,
    },
  }),
  recent_delivery: defineTrigger({
    key: "recent_delivery", noun: "Webhook Delivery",
    display: { hidden: true, label: "New Webhook Delivery", description: "Triggers when a webhook delivery attempt is recorded." },
    operation: {
      type: "polling", canPaginate: true, perform: recent, sample: deliverySample, outputFields: deliveryFields,
    },
  }),
};

module.exports = { searches, triggers };
