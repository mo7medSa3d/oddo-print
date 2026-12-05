import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const load = (path) => readFileSync(path, "utf8");

test("platform stats API omits retired Cloud-relay print fields", () => {
  const src = load("src/app/api/platform/stats/route.ts");
  assert.doesNotMatch(src, /\b(queueNow|agents|printers|logicalUsage|jobs24h|gateway_metrics_print_jobs)\b/);
});

test("auth reset and email verify guard audit writes on tenant presence", () => {
  const reset = load("src/app/api/auth/reset-password/route.ts");
  const verify = load("src/app/api/auth/verify-email/route.ts");
  assert.match(reset, /if\s*\(\s*auditTenantId\s*\)/);
  assert.match(verify, /if\s*\(\s*tenantId === auditTenantId && auditTenantId\s*\)/);
});

test("health route uses bounded queryWithTimeout and session tokens prevent grace-window forks", () => {
  const health = load("src/app/api/health/route.ts");
  const tokens = load("src/lib/session-tokens.ts");
  assert.match(health, /queryWithTimeout\(/);
  assert.match(tokens, /WHERE family_id = \$\{row\.familyId\}/);
  assert.match(tokens, /remainingSec/);
});

test("UI globals define focus ring and RTL-safe tagline reveal", () => {
  const css = load("src/app/globals.css");
  const tagline = load("src/components/marketing/TaglineReveal.tsx");
  assert.match(css, /--color-focus:\s*var\(--focus-ring\)/);
  assert.match(css, /\.pg-slide-in-left\b/);
  assert.match(tagline, /rtl:tracking-normal/);
});
