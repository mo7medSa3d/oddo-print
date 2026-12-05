"""Core security, configuration, and hygiene tests for Gateway and deployment."""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestSecurityAndInfra(unittest.TestCase):
    def test_env_example_documents_required_secrets(self):
        env = (ROOT / ".env.example").read_text(encoding="utf-8")
        for key in (
            "DATABASE_URL",
            "GATEWAY_JWT_SECRET",
            "TRUST_PROXY_SECRET",
            "PLATFORM_TENANT_ID",
            "LICENSE_SIGNING_PRIVATE_KEY_PEM",
            "LICENSE_SIGNING_PUBLIC_KEY_PEM",
            "LICENSE_REFRESH_SECRET",
        ):
            self.assertIn(key, env)

    def test_docker_and_codeowners_hardening(self):
        dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8")
        compose = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
        caddyfile = (ROOT / "Caddyfile").read_text(encoding="utf-8")
        owners = (ROOT / ".github/CODEOWNERS").read_text(encoding="utf-8")

        self.assertIn("USER node", dockerfile)
        self.assertIn("HEALTHCHECK", dockerfile)
        self.assertIn("no-new-privileges:true", compose)
        self.assertIn("stop_grace_period: 30s", compose)
        self.assertIn("admin 127.0.0.1:2019", caddyfile)
        self.assertIn("max_size 8MiB", caddyfile)
        self.assertIn("header_up X-Forwarded-For {http.request.remote.host}", caddyfile)
        self.assertIn("header_up -X-Real-Ip", caddyfile)
        self.assertIn("dial_timeout 10s", caddyfile)
        self.assertIn("response_header_timeout 60s", caddyfile)
        self.assertIn("/odoo_addons19/print_gateway/models/crypto.py", owners)
        self.assertIn("/odoo_addons_20/print_gateway/models/crypto.py", owners)
        self.assertIn("/src/app/api/license/*", owners)

    def test_removed_legacy_dependencies_and_dead_files_stay_gone(self):
        pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
        self.assertNotIn("ws", pkg.get("dependencies", {}))
        self.assertNotIn("axe-core", pkg.get("devDependencies", {}))
        for dead in (
            "src/lib/payload.ts",
            "src/lib/routing.ts",
            "src/lib/manual-usage-report.ts",
            "src/components/UpgradeLimitDialog.tsx",
            "src/components/marketing/SpotlightSurface.tsx",
            "src/desktop/components/PrinterSharingControl.tsx",
            ".github/workflows/https-staging-security.yml",
        ):
            self.assertFalse((ROOT / dead).exists(), f"Dead file should stay removed: {dead}")


if __name__ == "__main__":
    unittest.main()
