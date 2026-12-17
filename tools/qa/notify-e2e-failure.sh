#!/usr/bin/env bash
# set -e without -x: keep the Slack webhook URL out of the run log.
set -euo pipefail

# tools/qa/notify-e2e-failure.sh
# Posts a Slack card when "E2E / BrowserStack" is anything but green, the
# config check included: a run that dies there tested nothing, and used to be a
# red run on the Actions tab that nobody was told about.
#
# Env:
#   E2E_CONFIG_RESULT   needs.configuration.result
#   E2E_RESULT          needs.e2e.result
#   E2E_EVENT           schedule | workflow_dispatch
#   E2E_RUN_URL         link to the run
#   E2E_REF             branch the run used
#   SLACK_WEBHOOK_URL   required unless E2E_NOTIFY_DRY_RUN=1
#   E2E_NOTIFY_DRY_RUN  1 prints the payload and never posts
#
# Only an explicit `success` from both jobs is green, so an empty, skipped or
# cancelled result still alerts.
CONFIG="${E2E_CONFIG_RESULT:-}"
SUITE="${E2E_RESULT:-}"
EVENT="${E2E_EVENT:-}"

if [ "$CONFIG" = "success" ] && [ "$SUITE" = "success" ]; then
  echo "ok"
  exit 0
fi

if [ "$CONFIG" != "success" ]; then
  REASON="The run was rejected at the config check, so no device test ran."
  if [ "$EVENT" = "schedule" ]; then
    REASON="$REASON Nightly E2E is not configured: set E2E_ANDROID_APP and/or E2E_IOS_APP to uploaded E2E builds."
  fi
else
  case "$SUITE" in
    failure) REASON="The suite failed on at least one platform." ;;
    cancelled) REASON="The run was cancelled (timeout or manual), so the suite did not finish." ;;
    skipped) REASON="Nothing ran: the suite job was skipped." ;;
    *) REASON="The suite ended without a success (result: ${SUITE:-unknown})." ;;
  esac
fi

PAYLOAD=$(jq -n \
  --arg header "❌ RN Nightly E2E failed" \
  --arg rows "$REASON" \
  --arg link "<${E2E_RUN_URL:-https://github.com/perawallet/pera-react-native/actions}|Open the run> (${EVENT:-unknown} on ${E2E_REF:-unknown})" \
  '{
    username: "Pera CI",
    blocks: [{ type: "header", text: { type: "plain_text", text: $header, emoji: true } }],
    attachments: [{
      color: "#ec0000",
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: $rows } },
        { type: "section", text: { type: "mrkdwn", text: $link } }
      ]
    }]
  }')

printf '%s\n' "$PAYLOAD"

if [ "${E2E_NOTIFY_DRY_RUN:-0}" = "1" ]; then
  exit 0
fi

# A failing run with nowhere to post is itself a failure: a silent alert path
# is how a week of red nights went unnoticed.
if [ -z "${SLACK_WEBHOOK_URL:-}" ]; then
  echo "SLACK_WEBHOOK_URL is not set, so the failed E2E run could not be reported" >&2
  exit 1
fi

# --fail-with-body: without it curl exits 0 on a 4xx/5xx and the card never arrives.
printf '%s' "$PAYLOAD" | curl -sS --fail-with-body --retry 2 --max-time 30 -X POST "$SLACK_WEBHOOK_URL" \
  -H "Content-Type: application/json" -d @-
