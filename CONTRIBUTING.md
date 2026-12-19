# Contributing to Avatcado for Zapier

Use Node.js 22, npm, Git, a POSIX shell, tar and unzip. macOS and Linux are suitable. The app runs on the Node version [Zapier supports](https://docs.zapier.com/integrations/build-cli/overview). Use the pinned project CLI. Do not log in to Zapier to develop or test a change.

## Verify the SDK input

Run commands from the repository root. Start in a shell without deployment credentials. Select exactly one SDK source.

**Reviewed public commit**
Set `AVATCADO_NODE_REVISION` to the reviewed 40-character lowercase commit hash from [avatcado/avatcado-node](https://github.com/avatcado/avatcado-node). The script checks out that exact revision in a new directory and uses its locked build dependencies.

```sh
export AVATCADO_NODE_REVISION='<reviewed commit>'
sh scripts/check.sh "$PWD/dist"
```

**Reviewed development archive**
Use an independently obtained SHA-256 digest. The verifier checks the file before installation. This mode also runs without network access when the public npm packages are already cached.

```sh
export AVATCADO_NODE_TARBALL='/absolute/path/to/reviewed-client.tgz'
export AVATCADO_NODE_SHA256='<approved sha256>'
npm_config_offline=true sh scripts/check.sh "$PWD/dist"
```

**Approved registry release**
After independent verification of the released client, provide `AVATCADO_NODE_REGISTRY_SHA256` by itself. This selects exactly `@avatcado/node@0.10.0` from the public npm registry. A mismatch fails before installation. A reviewed development pin must never be treated as registry verification.

Choose a new output directory for every run. Use the actual 0.10.0 candidate. The verifier rejects older versions, prereleases, other patch versions and unexpected runtime dependencies. It verifies the installed client entry byte for byte. Keep candidate ZIPs local or in restricted testing. A development archive cannot establish a registry release.

## Iterate on a change

The output folder contains only `avatcado-zapier-pair-<version>.zip`. It holds the two unmodified CLI archives. The wrapper has a fixed order, timestamp and compression mode so the same two inputs produce identical wrapper bytes. A new CLI build may change the inner ZIP timestamps. Use the original pair and the SHA-256 printed by the verifier. Candidate verification must check both archives together.

The check prints the path to the isolated consumer. It contains the extracted application and a separately copied harness. Run `npm test`, `npm run example` and `node consumer.js` there. For a change to this repository, rerun `scripts/check.sh` from the source checkout. Keep development tools and test files outside the deployment ZIPs.

1. Add a failing case in `tests/platform.test.js`. Use the existing synthetic contract and the request recorder in `tests/harness.js`. Never use a customer's task history.
2. Keep the operation key, input keys, output types, polling identity and connection label stable. Make any incompatible change explicit and document migration.
3. Exercise the normal, unavailable, malformed and permission-denied paths. Verify that optional flags preserve false and that new outputs do not reveal credentials or callback contents.
4. Update examples and the changelog. Run the full acceptance check. Verify the standalone example and the reported SHA-256 values.

The official platform test harness exercises authentication, creates, searches and polling. The dropdown tests supply a local replacement for Zapier’s cursor storage. Keep it separate from the failed-delivery poll, which follows at most one continuation per run. See the [Zapier CLI paging guide](https://docs.zapier.com/integrations/build-cli/overview) for cursor storage and the execution budget. The CLI must reject an invalid application and accept the real one with `validate --without-style`. Build runs with `--skip-dep-install --skip-validation` only after the clean runtime installation and mandatory local validation. The default CLI otherwise also contacts Zapier for online style checks. The local verifier uses a clean CLI home, disables analytics and blocks outgoing Node sockets for its CLI and offline test runs.

## Dependencies

Keep `zapier-platform-core` and `zapier-platform-cli` at matching reviewed versions. The temporary development lock in `scripts/dependencies.lock.json` pins public packages independently of the unpromoted SDK. Regenerate it with `node scripts/lock.mjs` after reviewing a dependency or version change. Review the diff, installation warnings, engine support and dependency licenses before accepting an update.

The runtime dependencies of Zapier Platform 19.4.0 include deprecated `node-abort-controller` and `crypto-js`. The CLI also reports deprecated development packages. Track upstream releases through Dependabot and review the full lock on each upgrade. Avoid untested transitive substitutions.

## Optional loopback verification

A separate trusted harness can attach the installed consumer to a constrained HTTP broker. It must bind an explicit port on `127.0.0.1`, enforce the fixture request allowlist and return only synthetic responses. All 53 SDK operations start concurrently before the broker releases responses. The consumer then retrieves the five exact callback samples and checks their signatures, body mutations and timestamps. It processes supported scenarios with the installed Zapier handler using those responses again. This avoids duplicate requests while keeping the platform timeout independent of the broker's collection window.

```sh
AVATCADO_BASE_URL=http://127.0.0.1:8080 node consumer.js --gateway
```

Run that command only inside the isolated consumer with a prepared broker. The consumer rejects remote domains, credentials in URLs, redirects and paths. It uses a fixed synthetic credential. This option is absent from both CLI ZIPs. Without `--gateway` the consumer stays offline. The connector itself has a fixed API origin.

Report sensitive issues through [SECURITY.md](SECURITY.md).
