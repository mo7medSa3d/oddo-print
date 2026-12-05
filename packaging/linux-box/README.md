# Yaseir Print Box (Raspberry Pi / Linux Appliance)

A zero-touch commercial IoT Box alternative for **Odoo 19 & Odoo 20 Direct Print**. Runs on **Raspberry Pi OS Lite (64-bit ARM64)** or any Debian/Ubuntu Linux x86_64/ARM64 mini-PC.

## Recommended Hardware BOM
- **Board:** Raspberry Pi 4 (2 GB+) or Raspberry Pi Zero 2 W (for 1–2 thermal printers)
- **Storage:** 16 GB or 32 GB **High-Endurance** microSD card (SanDisk MAX Endurance / Samsung PRO Endurance)
- **Power:** Official 5V/3A USB-C PSU (avoid weak phone chargers)
- **Network:** Ethernet preferred for POS/kitchen reliability; Wi-Fi with automatic hotspot fallback supported

## Build Linux Binaries
From `agent/` (with `aarch64-linux-gnu-gcc` installed for ARM64 cross-compile, or natively on Raspberry Pi):
```bash
export YASEIR_LICENSE_PUBLIC_KEY_B64="<your-base64-ed25519-pubkey>"
make linux-arm64   # produces yaseir-agent-linux-arm64 & yaseir-agent-cli-linux-arm64
make linux-amd64   # produces yaseir-agent-linux-amd64 & yaseir-agent-cli-linux-amd64
```

## One-Command Installation on Raspberry Pi
Copy `packaging/linux-box/` together with the built binaries to the Pi, then run:
```bash
sudo bash install-yaseir-box.sh
```
The installer:
1. Installs `cups`, `avahi-daemon` (mDNS), and `network-manager`.
2. Creates a dedicated unprivileged `yaseir` user (`lp`, `dialout`) with `0700` state directory `/var/lib/yaseir`.
3. Installs persistent `udev` rules (`/dev/yaseir-usb-<vid>-<pid>-<serial>`) so USB thermal/label printers never swap ports after a power cut.
4. Sets a unique hostname `yaseir-box-XXXX.local` and generates a `0600` 6-digit **Box PIN** at `/var/lib/yaseir/box-pin`.
5. Configures volatile `journald` (32 MB RAM cap) and Linux hardware watchdog (`15s`) for 24/7 retail power-cut resilience.
6. Enables automatic Wi-Fi Hotspot fallback (`Yaseir-Box-XXXX`, `http://10.42.0.1:8080`) if no Ethernet/Wi-Fi uplink comes up within 45s.

## Customer Setup Flow
1. Plug the Yaseir Box into power, Ethernet, and USB thermal/label/office printers.
2. Open `http://yaseir-box-XXXX.local:8080` from any phone or POS browser on the same network.
3. Enter the 6-digit **Box PIN**, paste the Odoo server URL + 6-character pairing code, and click **Pair Now**.
4. Click **Discover Printers**, toggle Odoo sharing, and click **Test Print**.

## Atomic Self-Update (with Automatic Rollback)
```bash
sudo /usr/local/bin/yaseir-update.sh /tmp/yaseir-agent-new <expected-sha256>
```
If `/health` does not return `"ok":true` within 15 seconds, the updater automatically restores the previous binary and restarts `yaseir-agent`.
