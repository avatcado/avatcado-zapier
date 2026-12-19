"use strict";

const { Avatcado } = require("@avatcado/node");

const resemblesSecret = /(?:avat|vtly)_(?:test|live)_|whsec_|bearer\s/i;
const keyFormat = /^(?:avat|vtly)_(?:test|live)_[a-zA-Z0-9_-]+$/;

function inputError(z, message) {
  throw new z.errors.Error(message, "invalid_input", 400);
}

function requireMatch(z, matches) {
  if (!matches) {
    throw new z.errors.Error("Avatcado returned inconsistent records. Check the original request before continuing.",
      "inconsistent_response", 502);
  }
}

function timestamp(value) {
  if (typeof value !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false;
  const day = value.slice(0, 10);
  return new Date(day).toISOString().slice(0, 10) === day;
}

// The SDK can read error codes from older top-level envelopes. Zapier can repeat
// a whole task, so require a current structured refusal before asking it to retry.
async function request(url, init) {
  const reply = await globalThis.fetch(url, init);
  if (reply.status !== 429 || reply.redirected) return reply;
  const body = await reply.clone().json().catch(() => null);
  const delay = reply.headers.get("retry-after");
  const validDelay = delay === null || (/^\d+$/.test(delay) && Number.isSafeInteger(Number(delay))) ||
    (/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(delay) && Number.isFinite(Date.parse(delay)));
  if (body?.error?.code === "rate_limit_exceeded" || (body?.error?.code === "burst_limit_exceeded" &&
      typeof body.error.message === "string" && body.error.message.trim() &&
      typeof body.meta?.request_id === "string" && body.meta.request_id.trim() &&
      !Object.hasOwn(body, "data") && validDelay)) return reply;
  // Withhold unsupported response bodies. No retry or monthly quota claim is safe.
  return new Response(null, { status: 429 });
}

function connection(z, bundle) {
  const key = bundle.authData?.apiKey;
  // Do not let an omitted key fall back to process.env or a shared client.
  if (typeof key !== "string" || key.length > 512 || !keyFormat.test(key)) {
    throw new z.errors.ExpiredAuthError("Reconnect Avatcado using a complete API key from the dashboard.");
  }
  return {
    api: new Avatcado({
      apiKey: key,
      fetch: request,
      baseUrl: "https://api.avatcado.com",
      timeout: 15000,
      totalTimeout: 15000,
      maxRetries: 0,
    }),
    simulated: key.startsWith("avat_test_") || key.startsWith("vtly_test_"),
  };
}

// Only fixed messages cross the task boundary. Upstream messages and bodies may
// contain customer identifiers or untrusted text from another service.
function fail(z, error) {
  if (error.statusCode === 401 || ["unauthorized", "key_revoked"].includes(error.code)) {
    throw new z.errors.ExpiredAuthError("Reconnect Avatcado with an active API key.");
  }
  if (error.statusCode === 429 && error.code === "burst_limit_exceeded") {
    if (error.retryAfter > 600) {
      throw new z.errors.Error("Avatcado reached its burst limit. Wait for the limit to reset before retrying.", "burst_limit", 429);
    }
    const delay = Math.max(1, error.retryAfter || 5);
    throw new z.errors.ThrottledError("Avatcado reached its burst limit. Space out these checks.", delay);
  }
  if (error.statusCode === 429 && error.code === "rate_limit_exceeded") {
    throw new z.errors.Error("Check the monthly quota in the Avatcado dashboard before retrying.", "rate_limit", 429);
  }
  if (error.statusCode === 429) {
    throw new z.errors.Error("Avatcado declined this request. Check the account limits before retrying.", "rate_limit", 429);
  }
  if (error.statusCode === 403) {
    throw new z.errors.Error("Check the Avatcado plan and permissions for this step.", "access_denied", 403);
  }
  if ([400, 422].includes(error.statusCode)) {
    inputError(z, "Check the mapped fields and country prefixes. Verify the requester number if supplied.");
  }
  throw new z.errors.Error("Avatcado could not confirm a result. Check the service and try again later.", "service_unavailable", 503);
}

function unwrap(z, result) {
  if (result.error) fail(z, result.error);
  return result.data.data;
}

const authentication = {
  type: "custom",
  fields: [
    {
      key: "apiKey", type: "password", label: "API Key", required: true,
      helpText: "Copy a key from [API Keys](https://www.avatcado.com/dashboard/keys). Use a test key while designing a Zap.",
    },
    {
      key: "accountLabel", type: "string", label: "Connection Name", required: true,
      helpText: "Use a short name such as Finance NL to identify this workspace. Keep sensitive data out of this field.",
    },
  ],
  connectionLabel: "{{bundle.inputData.connection_name}}",
  test: async (z, bundle) => {
    const { api, simulated } = connection(z, bundle);
    const label = bundle.authData.accountLabel;
    if (typeof label !== "string" || !label.trim() || label.length > 50 ||
        !/^[\p{L}\p{N} .()'-]+$/u.test(label) || resemblesSecret.test(label)) {
      inputError(z, "Choose a connection name of up to 50 letters, digits, spaces or simple punctuation.");
    }
    unwrap(z, await api.rates.list({ totalTimeout: 8000 }));
    return { connection_name: label.trim() + (simulated ? " (Test)" : " (Live)") };
  },
};

module.exports = { authentication, connection, fail, inputError, requireMatch, resemblesSecret, timestamp, unwrap };
