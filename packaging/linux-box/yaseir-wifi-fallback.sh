#!/usr/bin/env bash
set -euo pipefail

# Wait up to 45s for Ethernet or configured Wi-Fi to obtain an IPv4 address.
# If still offline, bring up a local WPA2 setup hotspot via NetworkManager so
# the operator can reach http://10.42.0.1:8080 from a phone or laptop.

WAIT_SECS="${YASEIR_WIFI_WAIT_SECS:-45}"
if ! [[ "$WAIT_SECS" =~ ^[0-9]+$ ]]; then
  WAIT_SECS=45
fi
HOTSPOT_CON="yaseir-setup-ap"
HOST_SUFFIX="$(hostname 2>/dev/null | tail -c 5 | tr '[:lower:]' '[:upper:]' | tr -dc 'A-Z0-9' || true)"
SSID="Yaseir-Box-${HOST_SUFFIX:-SETUP}"
PIN_FILE="/var/lib/yaseir/box-pin"

if ! command -v nmcli >/dev/null 2>&1; then
  echo "[wifi-fallback] nmcli not installed; skipping hotspot fallback."
  exit 0
fi

has_uplink() {
  nmcli -t -f STATE,TYPE,CONNECTION dev status 2>/dev/null \
    | grep -E "^connected:(ethernet|wifi):" \
    | grep -v ":${HOTSPOT_CON}$" >/dev/null 2>&1
}

for _ in $(seq 1 "$WAIT_SECS"); do
  if has_uplink; then
    echo "[wifi-fallback] Uplink active; setup hotspot not needed."
    nmcli con down "$HOTSPOT_CON" >/dev/null 2>&1 || true
    exit 0
  fi
  sleep 1
done

WIFI_DEV="$(nmcli -t -f DEVICE,TYPE dev status 2>/dev/null | awk -F: '$2=="wifi"{print $1; exit}')"
if [[ -z "$WIFI_DEV" ]]; then
  echo "[wifi-fallback] No Wi-Fi adapter detected; cannot start hotspot."
  exit 0
fi

# WPA2 requires 8..63 chars: derive from box PIN if present, else fallback passphrase.
PIN_VAL=""
if [[ -r "$PIN_FILE" ]]; then
  PIN_VAL="$(tr -dc '0-9A-Za-z' < "$PIN_FILE" || true)"
fi
if [[ "${#PIN_VAL}" -ge 6 ]]; then
  AP_PASS="YS${PIN_VAL:0:61}"
else
  AP_PASS="YaseirBox2026"
fi

echo "[wifi-fallback] No uplink after ${WAIT_SECS}s; starting setup hotspot SSID=${SSID} on ${WIFI_DEV} (http://10.42.0.1:8080)"
nmcli con delete "$HOTSPOT_CON" >/dev/null 2>&1 || true
nmcli dev wifi hotspot ifname "$WIFI_DEV" con-name "$HOTSPOT_CON" ssid "$SSID" password "$AP_PASS"
