#!/usr/bin/env bash
# Send a notification to your Telegram chat from the shell.
# Usage: ./scripts/notify.sh "your message here"
#
# Reads TELEGRAM_BOT_TOKEN and ALLOWED_CHAT_ID from ../.env

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$PROJECT_ROOT/.env"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "notify.sh: .env not found at $ENV_FILE" >&2
  exit 1
fi

# Parse .env without exporting to the shell env
TOKEN="$(grep -E '^TELEGRAM_BOT_TOKEN=' "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '"'"'")"
CHAT="$(grep -E '^ALLOWED_CHAT_ID=' "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '"'"'")"

if [[ -z "${TOKEN:-}" || -z "${CHAT:-}" ]]; then
  echo "notify.sh: TELEGRAM_BOT_TOKEN or ALLOWED_CHAT_ID missing in .env" >&2
  exit 1
fi

MESSAGE="${1:-}"
if [[ -z "$MESSAGE" ]]; then
  echo "notify.sh: usage: $0 \"message\"" >&2
  exit 1
fi

curl -sS -X POST "https://api.telegram.org/bot${TOKEN}/sendMessage" \
  --data-urlencode "chat_id=${CHAT}" \
  --data-urlencode "text=${MESSAGE}" \
  > /dev/null
