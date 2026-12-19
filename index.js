"use strict";

const { defineApp, version: platformVersion } = require("zapier-platform-core");
const { authentication, resemblesSecret } = require("./src/connection");
const { creates } = require("./src/validation");
const { searches, triggers } = require("./src/monitoring");

// Protect every task even if an upstream service unexpectedly echoes credentials.
for (const step of [...Object.values(creates), ...Object.values(searches), ...Object.values(triggers)]) {
  const perform = step.operation.perform;
  step.operation.perform = async (z, bundle) => {
    const value = await perform(z, bundle);
    if (resemblesSecret.test(JSON.stringify(value))) {
      throw new z.errors.Error("Sensitive fields were withheld. Check the Avatcado response.", "unsafe_response", 502);
    }
    return value;
  };
}

module.exports = defineApp({
  version: require("./package.json").version,
  platformVersion,
  authentication,
  // SDK requests contain identifiers in the query. Keep them out of HTTP traces.
  flags: { skipHttpPatch: true, cleanInputData: false },
  creates,
  searches,
  triggers,
});
