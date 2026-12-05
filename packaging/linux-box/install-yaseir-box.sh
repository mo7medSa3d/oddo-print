#!/usr/bin/env bash
set -euo pipefail

# Yaseir Print Box — Turnkey Raspberry Pi OS Lite (64-bit ARM64 / Linux AMD64) Installer
# Idempotent: safe to re-run for repairs or upgrades.
# Usage: sudo ./install-yaseir-box.sh [path-to-yaseir-agent-binary] [path-to-yaseir-agent-cli-binary]

if [[ "$(id -u)" -ne 0 ]]; then
  echo "ERROR: Please run as root (sudo $0 ...)" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARCH="$(uname -m)"
case "$ARCH" in
  aarch64|arm64) DEFAULT_SUFFIX="linux-arm64" ;;
  x86_64|amd64)  DEFAULT_SUFFIX="linux-amd64" ;;
  *) echo "ERROR: Unsupported architecture: $ARCH" >&2; exit 1 ;;
esac

AGENT_SRC="${1:-${SCRIPT_DIR}/yaseir-agent-${DEFAULT_SUFFIX}}"
CLI_SRC="${2:-${SCRIPT_DIR}/yaseir-agent-cli-${DEFAULT_SUFFIX}}"

if [[ ! -f "$AGENT_SRC" ]]; then
  echo "ERROR: Agent binary not found at $AGENT_SRC" >&2
  echo "Build it via: cd agent && make ${DEFAULT_SUFFIX}" >&2
  exit 1
fi

echo "[1/7] Installing system packages (CUPS, Avahi mDNS, NetworkManager, curl)..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  cups cups-client avahi-daemon network-manager curl ca-certificates

echo "[2/7] Creating dedicated yaseir service user and runtime directories..."
if ! id -u yaseir >/dev/null 2>&1; then
  useradd --system --home-dir /var/lib/yaseir --shell /usr/sbin/nologin --groups lp,dialout yaseir
else
  usermod -aG lp,dialout yaseir
fi
install -d -m 0700 -o yaseir -g yaseir /var/lib/yaseir /var/lib/yaseir/logs

echo "[3/7] Installing binaries and helper scripts..."
install -m 0755 "$AGENT_SRC" /usr/local/bin/yaseir-agent
if [[ -f "$CLI_SRC" ]]; then
  install -m 0755 "$CLI_SRC" /usr/local/bin/yaseir-agent-cli
fi
install -m 0755 "${SCRIPT_DIR}/yaseir-wifi-fallback.sh" /usr/local/bin/yaseir-wifi-fallback.sh
install -m 0755 "${SCRIPT_DIR}/yaseir-update.sh" /usr/local/bin/yaseir-update.sh

echo "[4/7] Installing udev USB printer rules & systemd services..."
install -m 0644 "${SCRIPT_DIR}/99-yaseir-printers.rules" /etc/udev/rules.d/99-yaseir-printers.rules
if udevadm control --reload-rules; then udevadm trigger || true; fi

install -m 0644 "${SCRIPT_DIR}/yaseir-agent.service" /etc/systemd/system/yaseir-agent.service
install -m 0644 "${SCRIPT_DIR}/yaseir-wifi-fallback.service" /etc/systemd/system/yaseir-wifi-fallback.service

echo "[5/7] Configuring unique mDNS hostname (yaseir-box-XXXX.local)..."
CURRENT_HOST="$(hostname)"
if [[ "$CURRENT_HOST" != yaseir-box-* ]]; then
  MAC_SUFFIX=""
  for addr_file in /sys/class/net/*/address; do
    [[ -r "$addr_file" ]] || continue
    mac=""
    read -r mac < "$addr_file" || [[ -n "$mac" ]] || continue
    [[ -n "$mac" && "$mac" != "00:00:00:00:00:00" ]] || continue
    mac="${mac//:/}"
    mac="${mac,,}"
    if [[ "$mac" =~ ^[0-9a-f]{4,}$ ]]; then
      MAC_SUFFIX="${mac: -4}"
      break
    fi
  done
  MAC_SUFFIX="${MAC_SUFFIX:-0001}"
  NEW_HOST="yaseir-box-${MAC_SUFFIX}"
  hostnamectl set-hostname "$NEW_HOST" 2>/dev/null || echo "$NEW_HOST" > /etc/hostname
  if ! grep -q "$NEW_HOST" /etc/hosts; then
    echo "127.0.1.1 $NEW_HOST" >> /etc/hosts
  fi
  CURRENT_HOST="$NEW_HOST"
fi

echo "[6/7] Hardening SD-card longevity (volatile journald + hardware watchdog)..."
mkdir -p /etc/systemd/journald.conf.d /etc/systemd/system.conf.d
cat >/etc/systemd/journald.conf.d/yaseir-volatile.conf <<'JEOF'
[Journal]
Storage=volatile
RuntimeMaxUse=32M
JEOF

cat >/etc/systemd/system.conf.d/yaseir-watchdog.conf <<'WEOF'
[Manager]
RuntimeWatchdogSec=15s
ShutdownWatchdogSec=2min
WEOF

# Enable Raspberry Pi BCM2835 hardware watchdog firmware parameter so RuntimeWatchdogSec engages
BOOT_CFG=""
if [[ -f /boot/firmware/config.txt ]]; then
  BOOT_CFG="/boot/firmware/config.txt"
elif [[ -f /boot/config.txt ]]; then
  BOOT_CFG="/boot/config.txt"
fi
if [[ -n "$BOOT_CFG" ]] && ! grep -Eq '^[[:space:]]*dtparam=watchdog=on([[:space:]]*(#.*)?)?$' "$BOOT_CFG"; then
  printf '\n[all]\ndtparam=watchdog=on\n' >> "$BOOT_CFG"
fi

systemctl restart systemd-journald || true

echo "[7/7] Enabling and starting services..."
systemctl daemon-reload
systemctl enable --now cups avahi-daemon yaseir-agent.service
systemctl enable yaseir-wifi-fallback.service

# Wait briefly for agent to generate /var/lib/yaseir/box-pin if first boot
for _ in $(seq 1 10); do
  [[ -f /var/lib/yaseir/box-pin ]] && break
  sleep 1
done

PIN_VAL="$(cat /var/lib/yaseir/box-pin 2>/dev/null || echo '(pending)')"
echo ""
echo "============================================================"
echo " Yaseir Print Box installed successfully!"
echo " Setup URL : http://${CURRENT_HOST}.local:8080"
echo " Box PIN   : ${PIN_VAL}"
echo " Service   : systemctl status yaseir-agent"
echo "============================================================"
