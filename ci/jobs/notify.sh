#!/usr/bin/env bash
# set -e without -x: keep the Slack webhook URL out of the run log.
set -euo pipefail

# The release card from bitrise.yml's _notify-card, one row per build. A row is
# ✅ only for an explicit success: a skipped build was skipped because
# something upstream failed, so it reads as a failed release, as on Bitrise.
# The exception is a job this host doesn't build (pera-admin's
# PERA_ADMIN_SKIP_JOBS, iOS on the Linux host): it gets ⏭ and leaves the card green.
case "$CI_TAG" in
  *-alpha.*) CHANNEL="Nightly" OVERALL="🌙" ;;
  *-rc.*) CHANNEL="RC" OVERALL="⭐" ;;
  *) CHANNEL="Release" OVERALL="🚀" ;;
esac
COLOR="#36a64f"

ROWS=""
# CI_RUN_URL is the run's page in the console, unset when the host names no
# console; a file link is that console's download of the run's artifact.
row() { # $1 job  $2 label  $3 destination  [$4 install link label]
  local emoji="✅" dest="$3" key status skipped install artifact
  key=$(printf '%s' "$1" | tr 'a-z-' 'A-Z_')
  status="CI_JOB_STATUS_$key" skipped="CI_JOB_HOST_SKIPPED_$key"
  install="CI_OUT_${key}_INSTALL_URL" artifact="CI_OUT_${key}_ARTIFACT"
  if [ "${!status:-}" = "skipped" ] && [ "${!skipped:-}" = "true" ]; then
    ROWS="${ROWS:+$ROWS$'\n'}⏭  *$2*  →  not built on this host"
    return
  fi
  if [ "${!status:-}" != "success" ]; then
    emoji="❌" OVERALL="❌" COLOR="#ec0000"
  fi
  if [ "${CI_UPLOADS_ENABLED:-false}" != "true" ] && [ "$dest" != "BrowserStack" ]; then
    dest="not uploaded"
  fi
  ROWS="${ROWS:+$ROWS$'\n'}${emoji}  *$2*  →  ${dest}"
  if [ -n "${CI_RUN_URL:-}" ]; then
    ROWS="$ROWS  ·  <${CI_RUN_URL}?job=$1|Build>"
  fi
  # A job carried over by a rerun has its outputs masked, which breaks the link.
  if [ -n "${!install:-}" ] && [[ "${!install}" != *'***'* ]]; then
    ROWS="$ROWS  ·  <${!install}|$4>"
  elif [ -n "${!artifact:-}" ] && [ -n "${CI_RUN_URL:-}" ]; then
    ROWS="$ROWS  ·  <${CI_RUN_URL%%#*}api/builds/$CI_RUN_ID/artifacts/${!artifact}|$4>"
  fi
}

# Tests get no row but still turn the card red: their failure is why the
# builds below were skipped.
if [ "${CI_JOB_STATUS_TEST:-}" != "success" ]; then
  OVERALL="❌" COLOR="#ec0000"
fi

# The two pipelines build different things; a row for a job the pipeline never
# has would read as a failed build.
if [ "${CARD_ROWS:-production}" = "staging" ]; then
  row android-staging "Android staging" "Firebase" APK
  row ios-staging "iOS staging" "TestFlight" IPA
  row web-staging "Web staging" "Artifact" Zip
  row smoke-ios "iOS smoke gate" "BrowserStack"
  row smoke-android "Android smoke gate" "BrowserStack"
else
  row android-production "Android production" "Play internal" APK
  row ios-production "iOS production" "TestFlight" IPA
  row web-production "Web production" "Artifact" Zip
fi

# Capped before it goes into the JSON: Slack drops the whole payload once a
# section passes 3000 characters. See tools/release/cap-changelog.sh.
CHANGELOG="${CI_OUT_CHANGELOG_TEXT:-Release build - see git history for changes}"
CHANGELOG=$(printf '%s' "$CHANGELOG" | ./tools/release/cap-changelog.sh 2500)

PAYLOAD=$(jq -n \
  --arg header "${OVERALL} RN ${CHANNEL} ${CI_TAG}" \
  --arg color "$COLOR" \
  --arg rows "$ROWS" \
  --arg notes "*Changes since last build:*"$'\n'"$CHANGELOG" \
  '{
    username: "Pera CI",
    blocks: [{ type: "header", text: { type: "plain_text", text: $header, emoji: true } }],
    attachments: [{
      color: $color,
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: $rows } },
        { type: "divider" },
        { type: "section", text: { type: "mrkdwn", text: $notes } }
      ]
    }]
  }')

printf '%s\n' "$PAYLOAD"

# While uploads are off Bitrise still posts the real card for the same tag, so
# a second one would only be noise in the channel. CI_SLACK_ENABLED is the
# console's Slack switch.
if [ "${CI_UPLOADS_ENABLED:-false}" != "true" ]; then
  echo "pera-ci: uploads disabled; not posting the card"
  exit 0
fi
if [ "${CI_SLACK_ENABLED:-false}" != "true" ]; then
  echo "pera-ci: Slack is off in the console; not posting the card"
  exit 0
fi

# --fail-with-body: without it curl exits 0 on a 4xx/5xx and the card silently
# never arrives.
printf '%s' "$PAYLOAD" | curl -sS --fail-with-body --retry 2 --max-time 30 -X POST "$SLACK_WEBHOOK_URL" \
  -H "Content-Type: application/json" -d @-
