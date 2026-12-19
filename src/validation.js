"use strict";

const { defineCreate } = require("zapier-platform-core");
const { connection, fail, inputError, requireMatch, resemblesSecret, timestamp } = require("./connection");
const fields = require("./fields");

function identifier(z, raw) {
  if (typeof raw !== "string" || raw.length > 64 || !raw.trim() ||
      !/^[a-zA-Z0-9 .-]+$/.test(raw) || resemblesSecret.test(raw)) {
    inputError(z, "Map one tax identifier per field. Include the country prefix and use only letters, digits, spaces, dots or hyphens.");
  }
  return raw.trim();
}

function option(z, value) {
  if (value == null || value === "") return undefined;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  inputError(z, "Choose Yes, No or leave the optional setting blank.");
}

function vatOptions(z, input) {
  const requester = input.requester_vat_number;
  return {
    requesterVatNumber: requester == null || requester === "" ? undefined : identifier(z, requester),
    cache: option(z, input.cache),
    fallback: option(z, input.fallback),
  };
}

function metadata(result, simulated) {
  return {
    request_id: result.data?.meta.requestId ?? result.error?.requestId ?? null,
    simulated: simulated || result.data?.meta.mode === "test" || result.data?.meta.source === "test" ||
      result.data?.data.results?.some((row) => row.meta?.source === "test") === true,
  };
}

// Compare the canonical forms accepted by Avatcado without changing the submitted input.
function canonical(raw, eori = false) {
  const clean = raw.toUpperCase().replace(/[\s.-]/g, "");
  if (eori) return clean.replace(/^EL(?=\d)/, "GR");
  return clean.replace(/(?:MWST|TVA|IVA|MVA)$/, "")
    .replace(/^(?:CHE|LI)(?=\d)/, "CH").replace(/^ABN(?=\d)/, "AU");
}

const european = new Set("AT BE BG CY CZ DE DK EE ES FI FR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK XI".split(" "));

function primary(country, eori) {
  if (country === "GB") return "hmrc";
  if (eori) return european.has(country) || country === "GR" ? "ec_eos" : undefined;
  if (european.has(country) || country === "EL") return "vies";
  if (country === "CH" || country === "LI") return "bfs";
  if (country === "NO") return "brreg";
  if (country === "AU") return "abr";
}

function complete(z, { data, meta }, original, context) {
  const { eori, mode, testKey, cache, includeCompany } = context;
  const expected = canonical(original, eori);
  const returned = eori ? data.eoriNumber : data.vatNumber;
  requireMatch(z, expected === returned && data.countryCode === expected.slice(0, 2) && timestamp(data.requestedAt));
  const simulated = testKey || mode === "test" || meta.source === "test";
  const provider = primary(data.countryCode, eori);
  const consistent = simulated ? testKey && mode === "test" && meta.source === "test"
    : provider !== undefined && provider === meta.source;
  const conventional = consistent && meta.stale === false && (
    (meta.sourceStatus === "live" && meta.cached === false && meta.cachedAt === null) ||
    (meta.sourceStatus === "cached" && meta.cached === true && !simulated && cache && timestamp(meta.cachedAt)));
  const result = {
    outcome: conventional ? (data.valid ? "registered" : "unregistered") : "review",
    valid: data.valid,
    country_code: data.countryCode,
    requested_at: data.requestedAt,
    source: meta.source,
    source_status: meta.sourceStatus,
    cached: meta.cached,
    cached_at: timestamp(meta.cachedAt) ? meta.cachedAt : null,
    stale: meta.stale,
    company_available: data.company !== null,
  };
  if (eori) result.eori_number = data.eoriNumber;
  else result.vat_number = data.vatNumber;
  if (!eori && data.consultationNumber) result.consultation_number = data.consultationNumber;
  if (includeCompany && data.company) {
    result.company_name = data.company.name;
    result.company_address = data.company.address;
  }
  return result;
}

const malformed = new Set(["invalid_vat_format", "invalid_eori_format"]);
const transient = new Set(["upstream_unavailable", "upstream_member_state_unavailable", "timeout", "network_error"]);

function incomplete(z, error, number, item = false) {
  const code = error.code;
  if (!item && [401, 403, 429].includes(error.statusCode)) fail(z, error);
  if (!item && error.statusCode === 422 && malformed.has(code)) {
    const eori = "eori_number" in number;
    const returned = eori ? error.eoriNumber : error.vatNumber;
    if (!returned || error.requesterVatNumber) fail(z, error);
    requireMatch(z, canonical(returned, eori) === canonical(eori ? number.eori_number : number.vat_number, eori));
  }
  let outcome = "review";
  if (transient.has(code) || error.statusCode >= 500) outcome = "pending";
  else if ((item || error.statusCode === 422) &&
      code === ("eori_number" in number ? "invalid_eori_format" : "invalid_vat_format")) outcome = "malformed";
  else if (!item && code !== "parse_error") fail(z, error);
  const known = malformed.has(code) || transient.has(code) || ["parse_error", "validation_error", "internal_error"].includes(code);
  const row = { ...number, valid: null, outcome, error_code: known ? code : "unknown_error" };
  if (Number.isSafeInteger(error.retryAfter) && error.retryAfter > 0) row.retry_after_seconds = error.retryAfter;
  return row;
}

function check(kind) {
  const eori = kind === "eori";
  return async (z, bundle) => {
    const { api, simulated } = connection(z, bundle);
    const input = bundle.inputData;
    const includeCompany = option(z, input.include_company);
    const key = kind + "_number";
    const number = identifier(z, input[key]);
    const options = eori ? { cache: option(z, input.cache) } : vatOptions(z, input);
    const result = eori
      ? await api.eori.validate({ eoriNumber: number, ...options })
      : await api.vat.validate({ vatNumber: number, ...options });
    const context = {
      includeCompany, eori, testKey: simulated, mode: result.data?.meta.mode,
      cache: options.cache ?? !options.requesterVatNumber,
    };
    return {
      ...metadata(result, simulated),
      ...(result.error ? incomplete(z, result.error, { [key]: number }) : complete(z, result.data, number, context)),
    };
  };
}

async function batch(z, bundle) {
  const { api, simulated } = connection(z, bundle);
  const input = bundle.inputData;
  const includeCompany = option(z, input.include_company);
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 50) {
    inputError(z, "Map between 1 and 50 line items.");
  }
  const vatNumbers = input.items.map((row) => identifier(z, row?.vat_number));
  const options = vatOptions(z, input);
  const result = await api.vat.validateBatch({ vatNumbers, ...options });
  const context = {
    includeCompany, eori: false, testKey: simulated, mode: result.data?.meta.mode,
    cache: options.cache ?? !options.requesterVatNumber,
  };
  // A request-level rejection cannot diagnose every supplier in the batch.
  if (result.error && [400, 422].includes(result.error.statusCode)) fail(z, result.error);
  const items = result.data?.data.results;
  if (items && items.length !== vatNumbers.length) {
    throw new z.errors.Error("The number of returned checks differs from the submitted rows.", "incomplete_batch", 502);
  }
  const summary = {
    ...metadata(result, simulated),
    total: vatNumbers.length, registered: 0, unregistered: 0, review: 0, pending: 0, malformed: 0,
  };
  const results = vatNumbers.map((vat_number, index) => {
    const item = items?.[index];
    if (item?.error) {
      requireMatch(z, canonical(item.error.vatNumber) === canonical(vat_number) &&
        canonical(item.meta.vatNumber) === canonical(vat_number));
    }
    const row = result.error
      ? incomplete(z, result.error, { vat_number })
      : item.error
        ? incomplete(z, item.error, { vat_number }, true)
        : complete(z, item, vat_number, context);
    summary[row.outcome] += 1;
    return { position: index + 1, simulated: summary.simulated, ...row };
  });
  return { ...summary, results };
}

const creates = {
  validate_vat: defineCreate({
    key: "validate_vat", noun: "VAT Check",
    display: { label: "Check VAT or GST Number", description: "Checks a VAT or GST registration and returns the answer, source and review status." },
    operation: {
      inputFields: [fields.vatNumber, ...fields.vatOptions],
      perform: check("vat"),
      outputFields: [...fields.metadata, ...fields.vatFields],
      sample: { ...fields.sampleMeta, ...fields.sampleVat },
    },
  }),
  validate_eori: defineCreate({
    key: "validate_eori", noun: "EORI Check",
    display: { label: "Check EORI Number", description: "Checks an EORI registration and indicates whether the registry provided trader details." },
    operation: {
      inputFields: [fields.eoriNumber, fields.cache, fields.company],
      perform: check("eori"),
      outputFields: [...fields.metadata, ...fields.eoriFields],
      sample: { ...fields.sampleMeta, ...fields.sampleEori },
    },
  }),
  validate_vat_batch: defineCreate({
    key: "validate_vat_batch", noun: "Batch Check",
    display: { label: "Check VAT or GST Numbers", description: "Checks up to 50 VAT or GST numbers in order and returns a decision for each line item." },
    operation: {
      inputFields: [{ key: "items", label: "Registrations", children: [fields.vatNumber], required: true }, ...fields.vatOptions],
      perform: batch, outputFields: fields.batchFields, sample: fields.sampleBatch,
    },
  }),
};

module.exports = { creates };
