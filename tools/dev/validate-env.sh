#!/usr/bin/env bash
set -euo pipefail

# tools/dev/validate-env.sh
# Fails fast when a required Bitrise env var / secret for the current workflow
# is missing, BEFORE expensive build steps run. Pure precondition check: reads
# env, reports, exits. Never mutates env, never prints secret values.
#
# Inputs (env):
#   VALIDATE_PROFILE  check-changes | test | ios | android | create-nightly-tag | e2e-dispatch   (required)
#   ENVIRONMENT       staging | production   (selects secret prefix)
#   DISTRIBUTION      firebase | play        (android distribution credential)
#
# Per-env secrets are configured in Bitrise under a STAGING_/PRODUCTION_ prefix
# and aliased to unprefixed names at build time by setup-env-secrets.sh. This
# script validates the PREFIXED source names so it can run before aliasing.
#
# bash 3.2 safe: the iOS build runs on macOS whose /bin/bash is 3.2.

PROFILE="${VALIDATE_PROFILE:-}"
if [ -z "$PROFILE" ]; then
  echo "ERROR: VALIDATE_PROFILE is not set" >&2
  exit 1
fi

if [ "${ENVIRONMENT:-}" = "production" ]; then
  PREFIX="PRODUCTION_"
else
  PREFIX="STAGING_"
fi

# Vars validated by their literal (global / unprefixed) name.
required_global=()
# Vars validated by their prefixed source name (${PREFIX}NAME).
required_prefixed=()
# Optional vars: warn if missing, never fail.
optional_global=()
optional_prefixed=()

case "$PROFILE" in
  check-changes)
    # Without BITRISE_API_TOKEN the workflow still completes (it falls back to
    # HAS_CHANGES=true), so the token is optional, not required.
    optional_global+=( "BITRISE_API_TOKEN" )
    ;;
  test)
    : # runs `pnpm test` only — no secrets required
    ;;
  create-nightly-tag)
    : # SSH-origin push uses the Bitrise app key; no secrets to validate here
    ;;
  e2e-dispatch)
    # Starts the GitHub "E2E / BrowserStack" workflow with the uploaded E2E app ids
    # (tools/qa/dispatch-e2e.sh); a missing token would only show once every build has finished.
    required_global+=( "E2E_DISPATCH_GITHUB_TOKEN" )
    ;;
  ios)
    required_global+=(
      "APP_STORE_CONNECT_API_KEY_CONTENT"
      "APP_STORE_CONNECT_API_KEY_ISSUER_ID"
      "APP_STORE_CONNECT_API_KEY_KEY_ID"
      "IOS_TEAM_ID"
      "SLACK_WEBHOOK_URL"
    )
    required_prefixed+=(
      "IOS_GOOGLE_SERVICE_INFO_BASE64"
      "IOS_PROVISIONING_PROFILE_NAME"
      "IOS_AUTOFILL_PROVISIONING_PROFILE_NAME"
      "IOS_WIDGET_PROVISIONING_PROFILE_NAME"
      "IOS_WATCH_PROVISIONING_PROFILE_NAME"
      "IOS_NOTIFICATION_SERVICE_PROVISIONING_PROFILE_NAME"
      "MAINNET_BACKEND_URL"
      "TESTNET_BACKEND_URL"
      "BACKEND_API_KEY"
    )
    optional_prefixed+=(
      "TESTNET_BAANX_CLIENT_KEY"
      # Unset, the archive ships a Drive button that always reports itself
      # unconfigured, or with no iCloud entitlement because app.config.builder
      # drops that plugin. Both are build-time, so a later remote-config flip
      # cannot recover them — the warning is the only signal before release.
      "GOOGLE_IOS_CLIENT_ID" "IOS_ICLOUD_CONTAINER_ID"
    )
    # AutoDraw LogicSig pins. Unprefixed: one set of card apps serves both
    # environments on testnet, and the template hash is environment-independent.
    # An empty pin fails closed on the device, so a missing secret would only
    # surface as auto funding never working in the release.
    required_global+=(
      "CARD_AUTODRAW_TEMPLATE_HASH"
      "TESTNET_CARD_W3CARD_APP_ID"
      "TESTNET_CARD_KILLSWITCH_APP_ID"
      "TESTNET_CARD_AUTODRAW_PROGRAM_HASH"
    )
    # Warn, not fail: an empty mainnet value fails closed on the device and the
    # card stays behind its remote-config gate, so a release need not wait on
    # them. USDC ids have code defaults.
    optional_global+=(
      "MAINNET_BAANX_CLIENT_KEY"
      "MAINNET_BAANX_TENANT_ID"
      "MAINNET_CARD_W3CARD_APP_ID"
      "MAINNET_CARD_KILLSWITCH_APP_ID"
      "MAINNET_CARD_AUTODRAW_PROGRAM_HASH"
      "TESTNET_CARD_USDC_ASSET_ID"
    )
    ;;
  android)
    required_global+=(
      "ANDROID_KEYSTORE_BASE64"
      "ANDROID_KEYSTORE_PASSWORD"
      "ANDROID_KEY_ALIAS"
      "ANDROID_KEY_PASSWORD"
      "SLACK_WEBHOOK_URL"
    )
    required_prefixed+=(
      "ANDROID_GOOGLE_SERVICES_BASE64"
      "FIREBASE_APP_ID_ANDROID"
      "MAINNET_BACKEND_URL"
      "TESTNET_BACKEND_URL"
      "BACKEND_API_KEY"
      # Empty, every attestation fails with ERR_APP_INTEGRITY_INVALID_PROJECT_NUMBER.
      "PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER"
    )
    # deploy_firebase needs only the Firebase service account. deploy_internal
    # (play: rc/stable) uploads the AAB to Play AND an APK to Firebase, so it
    # needs both. Resolve the effective channel here — validation can run before
    # the bitrise "Resolve distribution channel" step, so a play build must fail
    # fast on a missing Play key rather than after the Play upload succeeds.
    # An E2E build is built and uploaded to BrowserStack only, so it needs neither.
    if [ "${E2E_BUILD:-}" != "true" ]; then
      required_global+=( "FIREBASE_SERVICE_ACCOUNT_BASE64" )
    fi
    if [ "$("$(dirname "${BASH_SOURCE[0]}")/../release/resolve-distribution.sh")" = "play" ]; then
      required_global+=( "ANDROID_JSON_KEY_FILE" )
    fi
    optional_prefixed+=(
      "TESTNET_BAANX_CLIENT_KEY"
    )
    # AutoDraw LogicSig pins. Unprefixed: one set of card apps serves both
    # environments on testnet, and the template hash is environment-independent.
    # An empty pin fails closed on the device, so a missing secret would only
    # surface as auto funding never working in the release.
    required_global+=(
      "CARD_AUTODRAW_TEMPLATE_HASH"
      "TESTNET_CARD_W3CARD_APP_ID"
      "TESTNET_CARD_KILLSWITCH_APP_ID"
      "TESTNET_CARD_AUTODRAW_PROGRAM_HASH"
    )
    # Warn, not fail: an empty mainnet value fails closed on the device and the
    # card stays behind its remote-config gate, so a release need not wait on
    # them. USDC ids have code defaults.
    optional_global+=(
      "MAINNET_BAANX_CLIENT_KEY"
      "MAINNET_BAANX_TENANT_ID"
      "MAINNET_CARD_W3CARD_APP_ID"
      "MAINNET_CARD_KILLSWITCH_APP_ID"
      "MAINNET_CARD_AUTODRAW_PROGRAM_HASH"
      "TESTNET_CARD_USDC_ASSET_ID"
    )
    ;;
  web)
    # The Chrome Web Store upload checks its own credentials, and only on an
    # rc tag, so this needs just the same backend wiring as ios/android.
    required_global+=(
      "SLACK_WEBHOOK_URL"
    )
    # No BACKEND_API_KEY: the extension bakes none and authenticates with its
    # integrity token (apps/browser/scripts/web-config.mjs).
    required_prefixed+=(
      "MAINNET_BACKEND_URL"
      "TESTNET_BACKEND_URL"
    )
    # Firebase Web SDK / GA4 / Sentry are extension-only features that
    # degrade gracefully when unset (see extensions/platform-chrome/src/
    # services/firebase-app.ts) — optional here, but effectively required for
    # Remote Config, analytics, and crash reporting to work in staging/prod.
    optional_prefixed+=(
      "DISCOVER_BASE_URL" "STAKING_BASE_URL" "ONRAMP_BASE_URL" "TESTNET_BAANX_CLIENT_KEY"
      "FIREBASE_API_KEY" "FIREBASE_AUTH_DOMAIN" "FIREBASE_DATABASE_URL"
      "FIREBASE_PROJECT_ID" "FIREBASE_STORAGE_BUCKET" "FIREBASE_MESSAGING_SENDER_ID"
      "FIREBASE_APP_ID" "FIREBASE_MEASUREMENT_ID" "GA_MEASUREMENT_API_SECRET"
      "SENTRY_DSN"
      # Unset means push notifications are silently off for the whole build:
      # ChromePushNotificationService.getPushToken() returns undefined before
      # it ever calls getToken, so devices register with no push_token and
      # nothing surfaces at runtime. The warning is the only signal.
      "FIREBASE_VAPID_KEY"
    )
    # The extension ships Pera Card too: the same AutoDraw pins as ios/android.
    required_global+=(
      "CARD_AUTODRAW_TEMPLATE_HASH"
      "TESTNET_CARD_W3CARD_APP_ID"
      "TESTNET_CARD_KILLSWITCH_APP_ID"
      "TESTNET_CARD_AUTODRAW_PROGRAM_HASH"
    )
    optional_global+=(
      "MAINNET_CARD_W3CARD_APP_ID"
      "MAINNET_CARD_KILLSWITCH_APP_ID"
      "MAINNET_CARD_AUTODRAW_PROGRAM_HASH"
    )
    ;;
  *)
    echo "ERROR: unknown VALIDATE_PROFILE '$PROFILE'" >&2
    exit 1
    ;;
esac

# tools/dev/generate-config.sh already fails a production build with no Reown
# project id; validating it here names the missing Bitrise secret instead. In
# staging a build without one is legal — v2 pairing is simply unavailable.
case "$PROFILE" in
  ios|android|web)
    if [ "${ENVIRONMENT:-}" = "production" ]; then
      required_prefixed+=( "REOWN_PROJECT_ID" )
    else
      optional_prefixed+=( "REOWN_PROJECT_ID" )
    fi
    ;;
esac

# The smoke gate runs at the end of the staging workflows and only reaches
# BrowserStack after a full native build and a store upload. Validate here so a
# missing credential costs seconds rather than a finished archive.
if [ "${RUN_SMOKE:-}" = "true" ]; then
  required_global+=(
    "BROWSERSTACK_USERNAME"
    "BROWSERSTACK_ACCESS_KEY"
  )
fi

# The E2E builds upload to BrowserStack as soon as they are built (tools/qa/upload-e2e-build.sh),
# so check the credentials before the native build rather than after it.
if [ "${RUN_E2E_UPLOAD:-}" = "true" ]; then
  required_global+=(
    "BROWSERSTACK_USERNAME"
    "BROWSERSTACK_ACCESS_KEY"
  )
fi

missing=()

is_set() {
  # indirect expansion, bash 3.2 safe; empty/unset both count as missing
  [ -n "${!1:-}" ]
}

# The mainnet AutoDraw program hash is compiled from both mainnet card app ids,
# so the three are all-or-nothing. Left empty they only warn above; a partial
# set would otherwise surface only on the device, as Auto funding failing closed.
case "$PROFILE" in
  ios|android|web)
    mainnet_autodraw_group=(
      "MAINNET_CARD_W3CARD_APP_ID"
      "MAINNET_CARD_KILLSWITCH_APP_ID"
      "MAINNET_CARD_AUTODRAW_PROGRAM_HASH"
    )
    group_unset=()
    for v in "${mainnet_autodraw_group[@]}"; do
      is_set "$v" || group_unset+=( "$v" )
    done
    if [ ${#group_unset[@]} -gt 0 ] && [ ${#group_unset[@]} -lt ${#mainnet_autodraw_group[@]} ]; then
      echo "ERROR: MAINNET_CARD_W3CARD_APP_ID, MAINNET_CARD_KILLSWITCH_APP_ID and MAINNET_CARD_AUTODRAW_PROGRAM_HASH must be set together" >&2
      missing+=( "${group_unset[@]}" )
    fi
    ;;
esac

for v in ${required_global[@]+"${required_global[@]}"}; do
  is_set "$v" || missing+=( "$v" )
done
for v in ${required_prefixed[@]+"${required_prefixed[@]}"}; do
  is_set "${PREFIX}${v}" || missing+=( "${PREFIX}${v}" )
done
for v in ${optional_global[@]+"${optional_global[@]}"}; do
  is_set "$v" || echo "WARNING: optional var $v is not set"
done
for v in ${optional_prefixed[@]+"${optional_prefixed[@]}"}; do
  is_set "${PREFIX}${v}" || echo "WARNING: optional var ${PREFIX}${v} is not set"
done

if [ ${#missing[@]} -gt 0 ]; then
  echo "ERROR: missing required env vars/secrets for profile '$PROFILE' (env=${ENVIRONMENT:-staging}):" >&2
  for v in ${missing[@]+"${missing[@]}"}; do
    echo "  - $v" >&2
  done
  exit 1
fi

echo "✓ env validation passed for profile '$PROFILE' (env=${ENVIRONMENT:-staging})"
