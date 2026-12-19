#!/bin/sh
set -eu

destination=${1:?Provide a new output directory}
work=$(mktemp -d "${TMPDIR:-/tmp}/avatcado-zapier.XXXXXXXX")
mkdir "$destination" "$work/reviewed"
unset AVATCADO_API_KEY AVATCADO_WEBHOOK_SECRET AVATCADO_BASE_URL ZAPIER_DEPLOY_KEY ZAPIER_API_KEY
unset LOG_TO_STDOUT DETAILED_LOG_TO_STDOUT NODE_PATH
export DISABLE_ZAPIER_ANALYTICS=1 NO_UPDATE_NOTIFIER=1 CI=true
export npm_config_registry=https://registry.npmjs.org/
export npm_config_audit=false npm_config_fund=false npm_config_ignore_scripts=true
revision=${AVATCADO_NODE_REVISION:-}

if [ -n "${AVATCADO_NODE_REGISTRY_SHA256:-}" ]; then
    [ -z "$revision${AVATCADO_NODE_TARBALL:-}${AVATCADO_NODE_SHA256:-}" ] || { echo "Select a single SDK source." >&2; exit 1; }
    node --input-type=module - <<'NODE'
if (!/^[a-f0-9]{64}$/.test(process.env.AVATCADO_NODE_REGISTRY_SHA256)) throw new Error("Expected a complete registry digest.");
NODE
    sdk=$(node -p 'require("./package.json").dependencies["@avatcado/node"]')
    [ "$sdk" = "^0.10.0" ] || { echo "Review the new SDK range before packaging." >&2; exit 1; }
    npm pack --ignore-scripts --pack-destination "$work/reviewed" @avatcado/node@0.10.0
    mv "$work/reviewed/avatcado-node-0.10.0.tgz" "$work/reviewed/client.tgz"
    export AVATCADO_NODE_TARBALL="$work/reviewed/client.tgz" AVATCADO_NODE_SHA256="$AVATCADO_NODE_REGISTRY_SHA256"
fi

if [ -n "${AVATCADO_NODE_TARBALL:-}" ]; then
    [ -z "$revision" ] || { echo "Select one reviewed SDK source." >&2; exit 1; }
    [ "$AVATCADO_NODE_TARBALL" = "$work/reviewed/client.tgz" ] || cp "$AVATCADO_NODE_TARBALL" "$work/reviewed/client.tgz"
    node --input-type=module - "$work/reviewed/client.tgz" <<'NODE'
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const sha = createHash("sha256").update(readFileSync(process.argv[2])).digest("hex");
if (sha !== process.env.AVATCADO_NODE_SHA256) throw new Error("The client digest differs from the reviewed package.");
NODE
else
    [ -z "${AVATCADO_NODE_SHA256:-}" ] || { echo "Supply the reviewed local SDK." >&2; exit 1; }
    case "$revision" in
      *[!0-9a-f]*|'') echo "Set AVATCADO_NODE_REVISION to a reviewed commit." >&2; exit 1 ;;
    esac
    [ "${#revision}" = 40 ] || { echo "Expected a 40-digit commit." >&2; exit 1; }
    export GIT_TERMINAL_PROMPT=0
    git init --quiet "$work/client"
    git -C "$work/client" -c credential.helper= -c core.hooksPath=/dev/null fetch --quiet --depth=1 --no-tags \
      https://github.com/avatcado/avatcado-node.git "$revision"
    [ "$(git -C "$work/client" rev-parse --verify 'FETCH_HEAD^{commit}')" = "$revision" ] || exit 1
    git -C "$work/client" -c core.hooksPath=/dev/null checkout --quiet --detach "$revision"
    (
        cd "$work/client"
        npm ci --ignore-scripts
        node_modules/.bin/tsup
        npm pack --ignore-scripts --pack-destination "$work/reviewed"
        mv "$work/reviewed"/avatcado-node-*.tgz "$work/reviewed/client.tgz"
    )
fi

node --require ./scripts/no-network.cjs --test scripts/checks.test.mjs
node scripts/package.mjs "$work" "$destination"
