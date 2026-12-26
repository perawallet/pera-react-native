#!/usr/bin/env bash
# tools/qa/smoke-test.sh
# Release smoke gate: uploads a freshly built artifact to BrowserStack and runs
# the account-creation case of the e2e suite (e2e/) against it.
#
# The gate answers one question — does a clean install launch, create a wallet,
# and reach the home screen? Anything broader belongs in the full e2e run
# (e2e/tools/browserstack.sh).
#
# The artifact MUST have been built with DISABLE_SCREEN_CAPTURE_PREVENTION=true.
# Appium cannot drive a FLAG_SECURE surface, so a store-configured build simply
# hangs here rather than failing usefully.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

PLATFORM="${1:-}"
ARTIFACT="${2:-}"

usage() {
  cat >&2 <<EOF
Usage: tools/qa/smoke-test.sh <ios|android> <artifact>

  ios      <artifact> is an .ipa already patched by tools/qa/patch-ipa-for-browserstack.sh
  android  <artifact> is an .apk (BrowserStack cannot install an .aab)

Environment:
  BROWSERSTACK_USERNAME        required
  BROWSERSTACK_ACCESS_KEY      required
  SMOKE_TAG                    Robot tag to select (default: release-gate)
  SMOKE_SUITE                  suite file (default: e2e/tests/onboarding.robot)
  SMOKE_RESULTS_DIR            Robot output dir (default: ./smoke-results)
  UV_VERSION                   uv release used to build the e2e venv
Any other variable is dropped unless ALLOWED_ENV in this script names it.
EOF
  exit 1
}

case "$PLATFORM" in
  ios | android) ;;
  *) usage ;;
esac

[[ -f "$ARTIFACT" ]] || { echo "Error: artifact '$ARTIFACT' not found" >&2; usage; }
: "${BROWSERSTACK_USERNAME:?BROWSERSTACK_USERNAME is required}"
: "${BROWSERSTACK_ACCESS_KEY:?BROWSERSTACK_ACCESS_KEY is required}"

# The gate installs and runs third-party test tooling (the BrowserStack SDK,
# Robot and their dependencies) on a runner that hands every step every secret.
# So the script restarts itself with only the names below: an allowlist, because
# a secret nobody listed must stay out. `exec` replaces the process, so this
# script's own /proc entry is clean too. Still open: on Bitrise the step's shell
# and the CLI above it keep every secret, and on the Linux stack the tooling runs
# as the same user. Closing that takes a job that is never given the secrets.
# Never list a pattern: E2E_* also matches a GitHub token and wallet phrases.
ALLOWED_ENV=(
  PATH HOME USER LOGNAME TMPDIR TERM TZ LANG LC_ALL LC_CTYPE
  # Reaching the network, and where uv keeps its downloads.
  HTTP_PROXY HTTPS_PROXY NO_PROXY http_proxy https_proxy no_proxy
  SSL_CERT_FILE SSL_CERT_DIR REQUESTS_CA_BUNDLE CURL_CA_BUNDLE
  XDG_CACHE_HOME XDG_DATA_HOME UV_CACHE_DIR
  # Read by this script.
  BROWSERSTACK_USERNAME BROWSERSTACK_ACCESS_KEY APP_VERSION
  SMOKE_TAG SMOKE_SUITE SMOKE_RESULTS_DIR SMOKE_STRICT UV_VERSION
  # Read by e2e/tools/browserstack.sh.
  E2E_DEVICE E2E_PARALLEL E2E_TIMINGS_FILE E2E_JOB_SECONDS E2E_SESSION_REUSE
  E2E_TEST_TIMEOUT
  # Lets the SDK label the BrowserStack build with the CI build it came from.
  CI BITRISE_IO BITRISE_BUILD_NUMBER BITRISE_BUILD_URL BITRISE_TRIGGERED_WORKFLOW_ID
)
if [ "${SMOKE_ENV_FILTERED:-}" != 1 ]; then
  FILTERED=(SMOKE_ENV_FILTERED=1)
  for name in "${ALLOWED_ENV[@]}"; do
    if [ -n "${!name+set}" ]; then FILTERED+=("$name=${!name}"); fi
  done
  exec env -i "${FILTERED[@]}" "$BASH" "$ROOT_DIR/tools/qa/smoke-test.sh" "$PLATFORM" "$ARTIFACT"
fi

# Its own tag rather than the suite's broader p0: a release gate should have
# exactly one reason to be red.
SMOKE_TAG="${SMOKE_TAG:-release-gate}"
SMOKE_SUITE="${SMOKE_SUITE:-$ROOT_DIR/e2e/tests/onboarding.robot}"
UV_VERSION="${UV_VERSION:-0.13.14}"

# Outside the scratch dir: the Robot report matters most when the run fails,
# and the trap below would take it with the venv.
RESULTS_DIR="${SMOKE_RESULTS_DIR:-$PWD/smoke-results}"
# The runner refuses a non-empty directory; a rerun replaces the default one's old results.
[ -n "${SMOKE_RESULTS_DIR:-}" ] || rm -rf "$RESULTS_DIR"
mkdir -p "$RESULTS_DIR"

WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT

# uv fetches a known interpreter rather than whatever the stack ships; pinned
# for reproducibility. The Bitrise stacks ship an older uv that lacks
# --require-build-hashes, so having some uv is not enough.
if [ "$(uv --version 2>/dev/null | cut -d' ' -f2)" != "$UV_VERSION" ]; then
  echo "--- Installing uv $UV_VERSION"
  curl -LsSf "https://astral.sh/uv/${UV_VERSION}/install.sh" \
    | env UV_INSTALL_DIR="$WORK_DIR/uv" INSTALLER_NO_MODIFY_PATH=1 sh >/dev/null
  PATH="$WORK_DIR/uv:$PATH"
fi

echo "--- Preparing the e2e venv"
LOCK="$ROOT_DIR/e2e/requirements-browserstack.lock"
uv venv --quiet --python 3.11 "$WORK_DIR/venv"
# --require-hashes skips what builds a source package, so those tools are held to
# the same lock.
uv pip install --quiet --python "$WORK_DIR/venv/bin/python" --require-hashes \
  --require-build-hashes --build-constraints "$LOCK" -r "$LOCK"

echo "--- Running '$SMOKE_TAG' from $SMOKE_SUITE"
export BROWSERSTACK_BUILD_NAME="RN smoke ${APP_VERSION:-local} ${PLATFORM}"
RUNNER_STATUS=0
E2E_VENV="$WORK_DIR/venv" E2E_RESULTS_DIR="$RESULTS_DIR" \
  "$ROOT_DIR/e2e/tools/browserstack.sh" "$PLATFORM" "$ARTIFACT" \
  --include "$SMOKE_TAG" "$SMOKE_SUITE" || RUNNER_STATUS=$?

VERDICT=$("$ROOT_DIR/tools/qa/smoke-verdict.sh" "$RESULTS_DIR") || true
if [ "$RUNNER_STATUS" -ne 0 ]; then VERDICT=fail; fi
# Written for the Bitrise publish step, which runs in a separate shell with no
# e2e venv and so cannot re-derive this itself.
printf '%s' "$VERDICT" >"$RESULTS_DIR/verdict"
echo "--- Smoke verdict: ${VERDICT}"

if [ "$VERDICT" = "ok" ]; then
  exit 0
fi

# SMOKE_STRICT is the mute switch for triage. Flipping it keeps the verdict
# flowing to Slack; the alternative people reach for under pressure is
# trusting the SDK's exit code, which reports success for failed runs.
if [ "${SMOKE_STRICT:-true}" = "true" ]; then
  exit 1
fi
echo "--- SMOKE_STRICT is off: reporting the failure without failing the build"
exit 0
