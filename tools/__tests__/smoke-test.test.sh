#!/usr/bin/env bash
set -uo pipefail

# tools/qa/smoke-test.sh runs third-party test tooling on a runner that hands every step every
# secret. These checks run the real script against stand-ins that record the environment they get.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

failures=0
check() { # $1 label  $2 expected  $3 actual
    if [ "$2" = "$3" ]; then
        echo "  ok    $1"
    else
        echo "  FAIL  $1: expected '$2', got '$3'"
        failures=$((failures + 1))
    fi
}

mkdir -p "$TMP/repo/tools/qa" "$TMP/repo/e2e/tools" "$TMP/bin"
cp "$ROOT/tools/qa/smoke-test.sh" "$ROOT/tools/qa/smoke-verdict.sh" "$TMP/repo/tools/qa/"
printf 'apk' >"$TMP/app.apk"

PINNED_UV=$(sed -n 's/^UV_VERSION="${UV_VERSION:-\(.*\)}"$/\1/p' "$ROOT/tools/qa/smoke-test.sh")
cat >"$TMP/bin/uv" <<STUB
#!/usr/bin/env bash
if [ "\$1" = --version ]; then echo "uv $PINNED_UV (stub)"; exit; fi
env >>"$TMP/uv.env"
echo "\$*" >>"$TMP/uv.args"
STUB
cat >"$TMP/repo/e2e/tools/browserstack.sh" <<STUB
#!/usr/bin/env bash
env >"$TMP/runner.env"
printf '%s\n' "\$@" >"$TMP/runner.args"
cat >"\$E2E_RESULTS_DIR/output.xml" <<XML
<robot><statistics><total><stat pass="\$(cat "$TMP/passed")" fail="0" skip="0">All Tests</stat></total></statistics></robot>
XML
STUB
chmod +x "$TMP/bin/uv" "$TMP/repo/e2e/tools/browserstack.sh"

run() { # $1 passing cases, then env assignments; sets $status
    printf '%s' "$1" >"$TMP/passed"
    shift
    rm -rf "$TMP/results" "$TMP"/*.env "$TMP"/*.args
    (cd "$TMP" && env PATH="$TMP/bin:$PATH" BROWSERSTACK_USERNAME=user \
        BROWSERSTACK_ACCESS_KEY='key with spaces' SMOKE_RESULTS_DIR="$TMP/results" "$@" \
        "$TMP/repo/tools/qa/smoke-test.sh" android "$TMP/app.apk") >/dev/null 2>&1
    status=$?
}
has() { grep -c "^$1=" "$2"; }
value() { sed -n "s/^$1=//p" "$TMP/runner.env"; }

SECRETS=(CWS_CRX_SIGNING_KEY_BASE64 CWS_SERVICE_ACCOUNT_BASE64 E2E_DISPATCH_GITHUB_TOKEN
    SMOKE_HARNESS_GITHUB_TOKEN BITRISE_BUILD_API_TOKEN ANDROID_KEYSTORE_BASE64
    PRODUCTION_BACKEND_API_KEY E2E_FUNDED_MNEMONIC A_SECRET_ADDED_LATER)
assignments=()
for name in "${SECRETS[@]}"; do assignments+=("$name=secret"); done
run 1 "${assignments[@]}"
check "a passing run is accepted" 0 "$status"
for name in "${SECRETS[@]}"; do
    check "$name does not reach the installer" 0 "$(has "$name" "$TMP/uv.env")"
    check "$name does not reach the test tooling" 0 "$(has "$name" "$TMP/runner.env")"
done
check "the BrowserStack login reaches the runner intact" 'user/key with spaces' \
    "$(value BROWSERSTACK_USERNAME)/$(value BROWSERSTACK_ACCESS_KEY)"
check "HOME reaches the runner" "$HOME" "$(value HOME)"
check "packages are installed by hash" 1 "$(grep -c -- '--require-hashes' "$TMP/uv.args")"
check "tools that build a package from source are pinned by hash" 1 \
    "$(grep -c -- '--require-build-hashes --build-constraints [^ ]*/requirements-browserstack.lock' "$TMP/uv.args")"
check "no package is seeded outside the lock" 0 "$(grep -c -- '--seed' "$TMP/uv.args")"

run 1 APP_VERSION=8.1.0 SMOKE_TAG=rc SMOKE_SUITE=/x/a.robot
check "the version names the BrowserStack build" 'RN smoke 8.1.0 android' "$(value BROWSERSTACK_BUILD_NAME)"
check "the tag and suite overrides still apply" 'rc /x/a.robot' "$(tail -n 2 "$TMP/runner.args" | xargs)"

mkdir -p "$TMP/old"
cat >"$TMP/old/uv" <<STUB
#!/usr/bin/env bash
if [ "\$1" = --version ]; then echo "uv 0.1.0 (stub)"; exit; fi
exit 2
STUB
cat >"$TMP/old/curl" <<STUB
#!/usr/bin/env bash
echo "\$*" >"$TMP/curl.args"
echo 'mkdir -p "\$UV_INSTALL_DIR" && cp "$TMP/bin/uv" "\$UV_INSTALL_DIR/uv"'
STUB
chmod +x "$TMP/old/uv" "$TMP/old/curl"
run 1 PATH="$TMP/old:$PATH"
check "an older uv on the machine is replaced by the pinned one" 0 "$status"
check "the pinned uv is the one downloaded" 1 "$(grep -c "/uv/$PINNED_UV/install.sh" "$TMP/curl.args")"

run 0
check "a run without a pass fails" 1 "$status"
check "the verdict is written for the publish step" fail "$(cat "$TMP/results/verdict")"
run 0 SMOKE_STRICT=false
check "SMOKE_STRICT=false still mutes a failure" 0 "$status"

# The funded settings carry a wallet's phrase, which the gate never needs.
settings=$(grep -oE '\$\{E2E_[A-Z_]+:-' "$ROOT/e2e/tools/browserstack.sh" | tr -d '${:-' | sort -u |
    grep -vE '^E2E_(FUNDED|VENV|RESULTS_DIR)')
check "the runner's settings were found" 1 "$([ "$(wc -l <<<"$settings")" -gt 3 ] && echo 1)"
assignments=()
for name in $settings; do assignments+=("$name=set"); done
run 1 "${assignments[@]}"
for name in $settings; do
    check "$name reaches the runner" set "$(value "$name")"
done

LOCK="$ROOT/e2e/requirements-browserstack.lock"
for pin in $(cat "$ROOT/e2e/requirements.txt" "$ROOT/e2e/requirements-browserstack.txt" | grep '=='); do
    check "$pin is in the lock" 1 "$(grep -ciF "$pin " "$LOCK")"
done

DEV_LOCK="$ROOT/e2e/requirements-dev.lock"
for pin in $(cat "$ROOT/e2e/requirements.txt" "$ROOT/e2e/requirements-dev.txt" | grep '=='); do
    check "$pin is in the dev lock" 1 "$(grep -ciF "$pin " "$DEV_LOCK")"
done

for tool in pip setuptools wheel; do
    check "$tool is in the lock with its hash" 1 "$(grep -A1 "^$tool==" "$LOCK" | grep -c -- '--hash=sha256:')"
done

if [ "$failures" -gt 0 ]; then
    echo "smoke-test: ${failures} failure(s)"
    exit 1
fi
echo "smoke-test: all checks passed"
