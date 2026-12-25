#!/usr/bin/env bash
set -uo pipefail

# Pins that tools/dev/validate-env.sh stops an Android build with no Play
# Integrity project number, under the per-env name only: an empty number fails
# every attestation on the device, long after the build has been uploaded.
#
# Each case runs the script under `env -i`, so the runner's own env can't
# satisfy or hide a requirement.

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/dev/validate-env.sh"

failures=0
check() { # $1 label  $2 expected  $3 actual
    if [ "$2" = "$3" ]; then
        echo "  ok    $1"
    else
        echo "  FAIL  $1: expected '$2', got '$3'"
        failures=$((failures + 1))
    fi
}

# Every name the android profile requires, set to a dummy value, for the
# environment's prefix. Words, one NAME=value per line.
android_env() { # $1 prefix (STAGING_ | PRODUCTION_)
    local p="$1" name
    for name in ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS \
        ANDROID_KEY_PASSWORD SLACK_WEBHOOK_URL FIREBASE_SERVICE_ACCOUNT_BASE64 \
        CARD_AUTODRAW_TEMPLATE_HASH TESTNET_CARD_W3CARD_APP_ID \
        TESTNET_CARD_KILLSWITCH_APP_ID TESTNET_CARD_AUTODRAW_PROGRAM_HASH; do
        echo "$name=x"
    done
    for name in ANDROID_GOOGLE_SERVICES_BASE64 FIREBASE_APP_ID_ANDROID \
        MAINNET_BACKEND_URL TESTNET_BACKEND_URL BACKEND_API_KEY; do
        echo "${p}${name}=x"
    done
    if [ "$p" = "PRODUCTION_" ]; then
        echo "PRODUCTION_REOWN_PROJECT_ID=x"
    fi
}

# $1 profile  $2 environment  then NAME=value pairs. Sets $status and $stderr.
run() {
    local profile="$1" environment="$2"
    shift 2
    stderr=$(env -i PATH="$PATH" VALIDATE_PROFILE="$profile" ENVIRONMENT="$environment" \
        "$@" bash "$SCRIPT" 2>&1 >/dev/null)
    status=$?
}

# Word splitting of android_env's output is intended: no value has a space.
# shellcheck disable=SC2046
run android staging $(android_env STAGING_) STAGING_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=x
check "android/staging with the project number passes" 0 "$status"

# shellcheck disable=SC2046
run android staging $(android_env STAGING_)
check "android/staging without the project number fails" 1 "$status"
case "$stderr" in
    *"  - STAGING_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER"*) found=yes ;;
    *) found=no ;;
esac
check "android/staging names the missing prefixed secret" yes "$found"

# shellcheck disable=SC2046
run android staging $(android_env STAGING_) PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=x
check "the bare name does not satisfy it" 1 "$status"

# shellcheck disable=SC2046
run android production $(android_env PRODUCTION_)
check "android/production without the project number fails" 1 "$status"
case "$stderr" in
    *"  - PRODUCTION_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER"*) found=yes ;;
    *) found=no ;;
esac
check "android/production names the missing prefixed secret" yes "$found"

# shellcheck disable=SC2046
run android production $(android_env PRODUCTION_) PRODUCTION_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=x
check "android/production with the project number passes" 0 "$status"

run ios staging \
    APP_STORE_CONNECT_API_KEY_CONTENT=x APP_STORE_CONNECT_API_KEY_ISSUER_ID=x \
    APP_STORE_CONNECT_API_KEY_KEY_ID=x IOS_TEAM_ID=x SLACK_WEBHOOK_URL=x \
    STAGING_TESTNET_CARD_USDC_ASSET_ID=x STAGING_IOS_GOOGLE_SERVICE_INFO_BASE64=x \
    STAGING_IOS_PROVISIONING_PROFILE_NAME=x STAGING_IOS_AUTOFILL_PROVISIONING_PROFILE_NAME=x \
    STAGING_IOS_WIDGET_PROVISIONING_PROFILE_NAME=x \
    STAGING_IOS_WATCH_PROVISIONING_PROFILE_NAME=x \
    STAGING_IOS_NOTIFICATION_SERVICE_PROVISIONING_PROFILE_NAME=x \
    STAGING_MAINNET_BACKEND_URL=x STAGING_TESTNET_BACKEND_URL=x STAGING_BACKEND_API_KEY=x \
    CARD_AUTODRAW_TEMPLATE_HASH=x TESTNET_CARD_W3CARD_APP_ID=x \
    TESTNET_CARD_KILLSWITCH_APP_ID=x TESTNET_CARD_AUTODRAW_PROGRAM_HASH=x
check "ios/staging passes with no project number" 0 "$status"

# The mainnet AutoDraw program hash is compiled from both mainnet card app ids,
# so the three are all-or-nothing: a partial set only surfaces on the device,
# as Auto funding failing closed.
android_staging() { # then extra NAME=value pairs
    # shellcheck disable=SC2046
    run android staging $(android_env STAGING_) STAGING_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=x "$@"
}
names() { # $1 var name; sets $found to yes when stderr lists it as missing
    case "$stderr" in
        *"  - $1"*) found=yes ;;
        *) found=no ;;
    esac
}

android_staging MAINNET_CARD_W3CARD_APP_ID=1 MAINNET_CARD_KILLSWITCH_APP_ID=2 \
    MAINNET_CARD_AUTODRAW_PROGRAM_HASH=h
check "android with the whole mainnet card set passes" 0 "$status"

android_staging MAINNET_CARD_KILLSWITCH_APP_ID=2
check "android with only the mainnet killswitch id fails" 1 "$status"
names MAINNET_CARD_AUTODRAW_PROGRAM_HASH
check "it names the missing program hash" yes "$found"
names MAINNET_CARD_W3CARD_APP_ID
check "it names the missing W3Card id" yes "$found"
names MAINNET_CARD_KILLSWITCH_APP_ID
check "it doesn't name the id that is set" no "$found"

android_staging MAINNET_CARD_W3CARD_APP_ID=1 MAINNET_CARD_KILLSWITCH_APP_ID=2
check "android with both mainnet app ids but no hash fails" 1 "$status"
names MAINNET_CARD_AUTODRAW_PROGRAM_HASH
check "it names the missing hash" yes "$found"

android_staging MAINNET_CARD_W3CARD_APP_ID= MAINNET_CARD_KILLSWITCH_APP_ID= \
    MAINNET_CARD_AUTODRAW_PROGRAM_HASH=
check "android with the mainnet card set empty passes" 0 "$status"

# shellcheck disable=SC2046
run android production $(android_env PRODUCTION_) PRODUCTION_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=x \
    MAINNET_CARD_KILLSWITCH_APP_ID=2
check "android/production with only the mainnet killswitch id fails" 1 "$status"

run ios staging \
    APP_STORE_CONNECT_API_KEY_CONTENT=x APP_STORE_CONNECT_API_KEY_ISSUER_ID=x \
    APP_STORE_CONNECT_API_KEY_KEY_ID=x IOS_TEAM_ID=x SLACK_WEBHOOK_URL=x \
    STAGING_IOS_GOOGLE_SERVICE_INFO_BASE64=x \
    STAGING_IOS_PROVISIONING_PROFILE_NAME=x STAGING_IOS_AUTOFILL_PROVISIONING_PROFILE_NAME=x \
    STAGING_IOS_WIDGET_PROVISIONING_PROFILE_NAME=x \
    STAGING_IOS_WATCH_PROVISIONING_PROFILE_NAME=x \
    STAGING_IOS_NOTIFICATION_SERVICE_PROVISIONING_PROFILE_NAME=x \
    STAGING_MAINNET_BACKEND_URL=x STAGING_TESTNET_BACKEND_URL=x STAGING_BACKEND_API_KEY=x \
    CARD_AUTODRAW_TEMPLATE_HASH=x TESTNET_CARD_W3CARD_APP_ID=x \
    TESTNET_CARD_KILLSWITCH_APP_ID=x TESTNET_CARD_AUTODRAW_PROGRAM_HASH=x \
    MAINNET_CARD_AUTODRAW_PROGRAM_HASH=h
check "ios with only the mainnet program hash fails" 1 "$status"

run web staging SLACK_WEBHOOK_URL=x STAGING_MAINNET_BACKEND_URL=x STAGING_TESTNET_BACKEND_URL=x \
    CARD_AUTODRAW_TEMPLATE_HASH=x TESTNET_CARD_W3CARD_APP_ID=x \
    TESTNET_CARD_KILLSWITCH_APP_ID=x TESTNET_CARD_AUTODRAW_PROGRAM_HASH=x \
    MAINNET_CARD_W3CARD_APP_ID=1
check "web with only the mainnet W3Card id fails" 1 "$status"

run web staging SLACK_WEBHOOK_URL=x STAGING_MAINNET_BACKEND_URL=x STAGING_TESTNET_BACKEND_URL=x \
    CARD_AUTODRAW_TEMPLATE_HASH=x TESTNET_CARD_W3CARD_APP_ID=x \
    TESTNET_CARD_KILLSWITCH_APP_ID=x TESTNET_CARD_AUTODRAW_PROGRAM_HASH=x
check "web with no mainnet card set passes" 0 "$status"

run test staging MAINNET_CARD_KILLSWITCH_APP_ID=2
check "profiles without card config ignore the mainnet card set" 0 "$status"

# shellcheck disable=SC2046
run android staging $(android_env STAGING_ | grep -v '^FIREBASE_SERVICE_ACCOUNT_BASE64=') \
    STAGING_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=x
check "android without the Firebase service account fails" 1 "$status"
# shellcheck disable=SC2046
run android staging $(android_env STAGING_ | grep -v '^FIREBASE_SERVICE_ACCOUNT_BASE64=') \
    STAGING_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=x E2E_BUILD=true
check "an E2E android build does not need it" 0 "$status"

run e2e-dispatch staging
check "e2e-dispatch without the token fails" 1 "$status"
names E2E_DISPATCH_GITHUB_TOKEN
check "it names the token" yes "$found"
run e2e-dispatch staging E2E_DISPATCH_GITHUB_TOKEN=x
check "e2e-dispatch with the token passes" 0 "$status"

run test staging RUN_E2E_UPLOAD=true
check "an E2E upload without BrowserStack credentials fails" 1 "$status"
names BROWSERSTACK_ACCESS_KEY
check "it names the access key" yes "$found"
run test staging RUN_E2E_UPLOAD=true BROWSERSTACK_USERNAME=x BROWSERSTACK_ACCESS_KEY=x
check "an E2E upload with BrowserStack credentials passes" 0 "$status"

run test staging RUN_SMOKE=true
check "the smoke gate without BrowserStack credentials fails" 1 "$status"
run test staging RUN_SMOKE=true BROWSERSTACK_USERNAME=x BROWSERSTACK_ACCESS_KEY=x
check "the smoke gate needs only the BrowserStack credentials" 0 "$status"

if [ "$failures" -gt 0 ]; then
    echo "validate-env: ${failures} failure(s)"
    exit 1
fi
echo "validate-env: all checks passed"
