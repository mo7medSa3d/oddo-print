#!/usr/bin/env bash
set -euo pipefail

# Atomic updater with SHA-256 verification and automatic health-check rollback.
# Usage: sudo yaseir-update.sh <new-binary-path> <expected-sha256>

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 <new-binary-path> <expected-sha256>" >&2
  exit 2
fi

for cmd in curl sha256sum systemctl; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: required command not found: $cmd" >&2
    exit 1
  fi
done

NEW_BIN="$1"
EXPECTED_SHA="$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]')"
TARGET_BIN="/usr/local/bin/yaseir-agent"
BACKUP_BIN="/usr/local/bin/yaseir-agent.prev"
HEALTH_URL="${YASEIR_HEALTH_URL:-http://127.0.0.1:8080/health}"
STAGE_BIN=""
trap '[[ -n "${STAGE_BIN:-}" && -e "$STAGE_BIN" ]] && rm -f "$STAGE_BIN"' EXIT

if [[ ! -f "$NEW_BIN" ]]; then
  echo "ERROR: new binary not found: $NEW_BIN" >&2
  exit 1
fi

ACTUAL_SHA="$(sha256sum "$NEW_BIN" | awk '{print $1}')"
if [[ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]]; then
  echo "ERROR: SHA-256 mismatch (expected $EXPECTED_SHA, got $ACTUAL_SHA)" >&2
  exit 1
fi

if [[ -f "$TARGET_BIN" ]]; then
  cp -a "$TARGET_BIN" "$BACKUP_BIN"
fi

# Atomic replace inside /usr/local/bin
STAGE_BIN="${TARGET_BIN}.new.$$"
install -m 0755 "$NEW_BIN" "$STAGE_BIN"
mv -f "$STAGE_BIN" "$TARGET_BIN"

if systemctl restart yaseir-agent.service; then
  for _ in $(seq 1 15); do
    if curl -fsS --max-time 2 "$HEALTH_URL" | grep -q '"ok":true'; then
      echo "Update verified healthy via $HEALTH_URL"
      exit 0
    fi
    sleep 1
  done
fi

echo "ERROR: Updated binary failed health check — rolling back!" >&2
if [[ -f "$BACKUP_BIN" ]]; then
  mv -f "$BACKUP_BIN" "$TARGET_BIN"
  systemctl restart yaseir-agent.service || true
fi
exit 1
