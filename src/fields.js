"use strict";

function field(key, label, type = "string", options = {}) {
  return { key, label, type, ...options };
}

function required(key, label, helpText) {
  return field(key, label, "string", { required: true, helpText });
}

const cache = field("cache", "Allow Cached Results", "boolean", {
  helpText: "Choose No for a fresh lookup. Leave blank for the API default.",
});
const company = field("include_company", "Include Company Details", "boolean", {
  default: "false",
  helpText: "Choose Yes only if this Zap needs company names and addresses in its task history. Some registers withhold details.",
});
const vatNumber = required("vat_number", "VAT or GST Number", "Include the country prefix. Use DE111111111 with a test key.");
const eoriNumber = required("eori_number", "EORI Number", "Include the country prefix. Use NL111111111 with a test key.");
const vatOptions = [
  field("requester_vat_number", "Requester VAT Number", "string", {
    helpText: "For VIES consultations, enter your own VAT number. This turns off cache and fallback unless you opt back in.",
  }),
  cache,
  field("fallback", "Allow National Registers", "boolean", {
    helpText: "Allow supported national registers during VIES outages on eligible plans. These answers require review.",
  }),
  company,
];

const metadata = [
  field("request_id", "Request ID"),
  field("simulated", "Test Result", "boolean"),
];
const common = [
  field("country_code", "Country Code"),
  field("outcome", "Outcome"),
  field("valid", "Registry Answer", "boolean"),
  field("requested_at", "Requested At", "datetime"),
  field("source", "Registry"),
  field("source_status", "Source Status"),
  field("stale", "Stale", "boolean"),
  field("cached", "Cached", "boolean"),
  field("cached_at", "Cached At", "datetime"),
  field("company_available", "Company Available", "boolean"),
  field("company_name", "Company Name"),
  field("company_address", "Company Address"),
  field("error_code", "Error Code"),
  field("retry_after_seconds", "Retry After Seconds", "integer"),
];
const vatFields = [
  field("vat_number", "VAT or GST Number"),
  field("consultation_number", "Consultation Number"),
  ...common,
];
const eoriFields = [field("eori_number", "EORI Number"), ...common];
const batchFields = [
  ...metadata,
  ...["total", "registered", "unregistered", "malformed", "pending", "review"].map(
    (key) => field(key, key[0].toUpperCase() + key.slice(1), "integer")
  ),
  { key: "results", label: "Checks", children: [
    field("position", "Row Number", "integer"), field("simulated", "Test Result", "boolean"), ...vatFields,
  ] },
];

const sampleMeta = { request_id: "example-request", simulated: true };
const sampleRow = {
  country_code: "DE", outcome: "registered", valid: true, source: "test", source_status: "live",
  requested_at: "2026-01-15T12:00:00.000Z", cached: false, cached_at: null, stale: false,
  company_available: true,
};
const sampleVat = { ...sampleRow, vat_number: "DE111111111" };
const sampleEori = { ...sampleRow, country_code: "NL", eori_number: "NL111111111" };
const sampleBatch = {
  ...sampleMeta, total: 2, registered: 1, unregistered: 0, pending: 1, malformed: 0, review: 0,
  results: [
    { position: 1, simulated: true, ...sampleVat },
    { position: 2, simulated: true, vat_number: "DE999999999", valid: null, outcome: "pending", error_code: "upstream_unavailable", retry_after_seconds: 300 },
  ],
};

module.exports = {
  field, required, cache, company, vatNumber, eoriNumber, vatOptions, metadata, vatFields,
  eoriFields, batchFields, sampleMeta, sampleVat, sampleEori, sampleBatch,
};
