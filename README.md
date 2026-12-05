# Yaseir — Direct Odoo 19 & 20 Printing & License-Only Control Plane

Yaseir delivers direct, low-latency physical printing for **Odoo 19 and Odoo 20** with zero cloud print relay. Odoo owns the durable print outbox and job state; the local **Go Agent** connects directly to Odoo over RFC 6455 WebSocket (`/api/agent/ws`) with automatic 5-second HTTPS polling fallback; sites run either the **Windows Tauri 2 Desktop Manager** (`src-tauri/`) or the **Linux / Raspberry Pi Print Box** (`packaging/linux-box/`); and **Yaseir Cloud** operates strictly as a **License-Only Gateway** issuing signed **Ed25519 v2** license bundles.

## Architecture

```text
Odoo 19 / 20 (odoo_addons19/ or odoo_addons_20/ — durable outbox + pg_notify)
        ⇅ Direct WSS /api/agent/ws + 5s HTTPS polling fallback
          (register / heartbeat / claim / ACK)
Go Agent (Windows service OR Linux/Raspberry Pi systemd Print Box)
        ↑ Managed locally by Windows Tauri 2 Desktop Manager OR Print Box Web UI (:8080)
        ↓
Windows Spooler / CUPS / RAW TCP 9100 / USB / IPP ──▶ Physical Printer

Yaseir Cloud (Next.js + PostgreSQL + Drizzle, 21 tables)
        ── Accounts, subscriptions & Ed25519 v2 licensing ONLY (/api/license/refresh, /api/license/verify)
```

| Component | Responsibility | Boundary |
|---|---|---|
| **Odoo 19 & 20 Addon (`print_gateway`)** | Business records, printer bindings, durable outbox, `pg_notify('print_gateway_job_ready', ...)`, `/api/agent/ws`, claim leases, ACKs | Single source of truth for print jobs; never forwards print payloads to Cloud |
| **Go Agent (`agent/`)** | Zero-dependency RFC 6455 WebSocket + 5s HTTPS fallback, offline Ed25519 v2 verification (`PinnedPublicKeyB64`), local SQLite recovery, physical print execution | Connects directly to Odoo over HTTPS; fail-closed if license is invalid or revoked |
| **Windows Tauri 2 Desktop Manager (`src-tauri/`)** | Admin-only Windows UI (UAC elevated) for Odoo HTTPS setup, Agent service control, pairing, printer discovery, and health | Local host management only; no second job queue or cloud mirroring |
| **Linux / Raspberry Pi Print Box (`packaging/linux-box/`)** | Zero-touch ARM64/AMD64 appliance with CUPS, persistent USB `udev` rules, mDNS (`yaseir-box-XXXX.local`), PIN-protected Web UI, Wi-Fi hotspot fallback, and atomic self-update | Headless LAN print appliance; connects directly to Odoo |
| **Yaseir Cloud (`src/`, `server.ts`)** | Tenant accounts, manual subscriptions, platform admin, and Ed25519 v2 license issuance/verification | Control plane only; no print-job APIs, queues, or dispatch workers |

> **Reliability boundary:** Claim tokens fence stale Agents, and jobs that cross the physical print boundary without a final ACK remain terminal (`unknown`) rather than replaying automatically.

## Requirements

| Dependency | Version / Notes |
|---|---|
| **Node.js / npm** | Node `>=24.15.0` (`.nvmrc`: `24.22.1`), npm `>=12.2.1` |
| **PostgreSQL** | 16+ (separate migration owner role and least-privilege runtime role) |
| **Go** | `1.26+` (`agent/go.mod`: `go 1.26.0`, CGO enabled for SQLite) |
| **Odoo** | 19.0 (`odoo_addons19/print_gateway`) or 20.0 (`odoo_addons_20/print_gateway`) |
| **Windows Site Host** | Windows 10/11 with Administrator privileges (Tauri 2 Desktop Manager + Go Agent service) |
| **Linux / Pi Print Box** | Raspberry Pi OS Lite 64-bit (ARM64) or Debian/Ubuntu (x86_64/ARM64) |
| **Docker & Caddy** | Containerized production deployment with automatic TLS |

## Quick Setup (Local Development)

```bash
cp .env.example .env
# Set local PostgreSQL credentials and development secrets in .env

npm ci
npm run db:reset      # Recreates schema and applies initial migration
npm run dev           # Starts custom server.ts (Next.js + security headers) on :3000
```

## Core Environment Configuration (`.env.example`)

Variables marked with `_FILE` support Docker Secrets (e.g., `GATEWAY_JWT_SECRET_FILE=/run/secrets/gateway_jwt_secret`).

| Variable | Prod Required | Default | Purpose |
|---|:---:|---|---|
| `NODE_ENV` | Yes | `development` | Set `production` in production |
| `PORT` / `HOSTNAME` | No | `3000` / `0.0.0.0` | HTTP bind port and interface |
| `DATABASE_URL` | Yes* | — | PostgreSQL URI (*or structured `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`/`_FILE`) |
| `GATEWAY_JWT_SECRET` | Yes | — | Session/JWT signing secret (`>= 32` chars; supports `_FILE`) |
| `APP_BASE_URL` | Yes | `http://localhost:3000` | Public `https://` origin (e.g., `https://print.example.com`) |
| `TRUST_PROXY` / `TRUST_PROXY_SECRET` | Yes | `0` / — | Set `TRUST_PROXY=1` behind Caddy with `>= 32`-char shared `X-Gateway-Proxy-Token` (`_FILE`) |
| `COOKIE_SECURE` | Yes | `1` | Must remain `1` in production (`0` for local HTTP dev only) |
| `PLATFORM_TENANT_ID` | Yes | — | Real platform workspace ID |
| `MANAGER_USERNAME` / `MANAGER_PASSWORD_HASH` | Yes | `admin` / — | Manager credentials; Argon2id hash in prod (`_FILE`; never enable plaintext in prod) |
| `LICENSE_SIGNING_PRIVATE_KEY_PEM` | Yes | — | Ed25519 PKCS#8 private key PEM for `/api/license/refresh` (`_FILE`) |
| `LICENSE_SIGNING_KEY_ID` / `LICENSE_SIGNING_PUBLIC_KEY_PEM` | No | `k1` / Derived | Key ID embedded in v2 bundles and optional SPKI public key override |
| `LICENSE_REFRESH_SECRET` | No | — | Optional `>= 32`-char bearer secret for machine-authenticated license calls (`_FILE`) |
| `YASEIR_LICENSE_PUBLIC_KEY_B64` | Agent | — | Base64 raw 32-byte Ed25519 public key pinned into Go Agent builds & Odoo |
| `GATEWAY_DOMAIN` / `YASEIR_DEPLOYMENT_ID` | Compose | — | Public TLS domain for Caddy and immutable non-secret release SHA |
| `POSTGRES_*` (`DB`, `USER`, `PASSWORD`, `OWNER_*`, `RUNTIME_*`) | Compose | `yasser_db` / `yaseir_*` | Separated bootstrap, migration-owner, and least-privilege runtime DB credentials |
| `PLATFORM_OWNER_EMAIL` / `PLATFORM_OWNER_PASSWORD` | Bootstrap | — | Initial owner account for `npm run platform:bootstrap` (`_FILE`) |
| `RESEND_API_KEY` / `EMAIL_FROM` | No | — | Optional transactional email provider for verification and password setup |
| `METRICS_SCRAPE_TOKEN_FILE` | No | — | Optional 64-hex-char token file for unattended read-only metrics |
| `LOG_LEVEL` | No | `info` (`debug` in dev) | `debug` \| `info` \| `warn` \| `error` |

## Build & Test Commands

```bash
# Gateway typecheck, lint, unit tests, and production build
npm run typecheck
npm run lint
npm test
npm run build

# Repository integrity & contract checks
npm run db:docs:check
npm run i18n:check
npm run i18n:odoo:check
npm run typography:check
python3 scripts/check-ui-copy.py
python3 scripts/verify-direct-print-architecture.py
npm run test:odoo:static

# Go Agent tests (with race detector)
cd agent && make test
```

## Production Deployment

### 1. Ed25519 Keypair & Pinning

```bash
openssl genpkey -algorithm ED25519 -out license_private.pem
openssl pkey -in license_private.pem -pubout -out license_public.pem
export YASEIR_LICENSE_PUBLIC_KEY_B64=$(openssl pkey -pubin -in license_public.pem -outform DER | tail -c 32 | base64 -w0)
```

Provide `license_private.pem` to Yaseir Cloud via `LICENSE_SIGNING_PRIVATE_KEY_PEM_FILE`, pin `YASEIR_LICENSE_PUBLIC_KEY_B64` into Agent release builds, and set `print_gateway.license_public_key_b64` in Odoo System Parameters.

### 2. Cloud Gateway (Docker Compose + Caddy TLS)

```bash
# Export required production secrets, GATEWAY_DOMAIN, APP_BASE_URL, and YASEIR_DEPLOYMENT_ID
docker compose up -d --build
```

- `database_roles` → `migrate` → `database_verify` configure least-privilege PostgreSQL roles and apply migrations before `gateway` starts.
- For initial workspace setup on existing deployments:
  ```bash
  npm run db:migrate
  npm run platform:bootstrap
  npm run db:provision-plans
  ```
- `gateway` runs non-root (`node`) with `cap_drop: [ALL]`, `no-new-privileges:true`, and `/api/health`. `caddy` runs non-root (`10001:10001`), manages automatic TLS, strips spoofed `X-Forwarded-For`, and injects `X-Gateway-Proxy-Token`.

### 3. Windows Agent & Tauri 2 Desktop Manager

```bash
# Build signed-license-pinned Go Agent binaries (requires YASEIR_LICENSE_PUBLIC_KEY_B64)
cd agent && make release

# Build Windows Tauri 2 Desktop Manager installer (PowerShell on Windows)
npm run desktop:build
```

1. Install `odoo_addons19/print_gateway` (Odoo 19) or `odoo_addons_20/print_gateway` (Odoo 20), configure Yaseir Cloud HTTPS URL + tenant API key + `license_public_key_b64`, and refresh the license.
2. Generate a pairing code in Odoo and pair the Desktop Manager directly with the **Odoo HTTPS URL** (never the Cloud Gateway URL).

### 4. Linux / Raspberry Pi Print Box

```bash
# Cross-compile for Raspberry Pi 64-bit (ARM64) or Linux x86_64 (AMD64)
cd agent
make linux-arm64   # requires aarch64-linux-gnu-gcc and YASEIR_LICENSE_PUBLIC_KEY_B64
make linux-amd64   # for Linux x86_64 mini-PCs
```

Copy `packaging/linux-box/` and the built binaries to the device and run:

```bash
sudo bash install-yaseir-box.sh
```

Open `http://yaseir-box-XXXX.local:8080` (or the `Yaseir-Box-XXXX` Wi-Fi hotspot fallback at `http://10.42.0.1:8080`), unlock with `/var/lib/yaseir/box-pin`, pair with Odoo, discover printers, and test print. Atomic updates with automatic health rollback run via `sudo /usr/local/bin/yaseir-update.sh <binary> <sha256>`.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — Direct print contract, component ownership, and reliability rules
- [DEPLOYMENT.md](DEPLOYMENT.md) — Production deployment, PostgreSQL role separation, and operations
- [SECURITY.md](SECURITY.md) — Threat model, session/cookie policy, and password screening
- [docs/DATABASE.md](docs/DATABASE.md) — 21-table schema reference and migration lifecycle
- [packaging/linux-box/README.md](packaging/linux-box/README.md) — Raspberry Pi / Linux Print Box hardware BOM and setup
- [CHANGELOG.md](CHANGELOG.md) — Release history
