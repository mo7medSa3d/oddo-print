import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { issueLicenseBundle, revokeLicenseBundle, verifyLicenseBundle } from "../src/lib/license-signer";
import { hashPassword, verifyPassword } from "../src/lib/password";

describe("core gateway security primitives", () => {
  it("issues, verifies, and revokes Ed25519 license bundles with canonical timestamps", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();

    const bundle = issueLicenseBundle(
      {
        license_id: "lic_test_01",
        tenant_id: "ten_test_01",
        odoo_db_uuid: "db-uuid-1234",
        plan: "pro",
        key_id: "k1",
        rev: 1,
        max_agents: 2,
        max_printers: 5,
        issued_at: "2026-12-05T08:00:00+02:00",
        expires_at: "2027-12-05T06:00:00Z",
        grace_until: "2027-12-12T06:00:00Z",
      },
      privPem,
    );

    expect(bundle.payload.issued_at).toBe("2026-12-05T06:00:00.000Z");
    const checkNow = Date.parse("2026-12-05T07:00:00Z");
    const verified = verifyLicenseBundle(
      bundle,
      pubPem,
      { expectedDbUuid: "db-uuid-1234" },
      checkNow,
    );
    expect(verified.ok).toBe(true);

    const revoked = revokeLicenseBundle(
      {
        license_id: bundle.payload.license_id,
        tenant_id: bundle.payload.tenant_id,
        odoo_db_uuid: bundle.payload.odoo_db_uuid,
        key_id: "k1",
        prev_rev: bundle.payload.rev,
        nowMs: checkNow,
      },
      privPem,
    );
    const afterRevoke = verifyLicenseBundle(
      revoked,
      pubPem,
      { expectedDbUuid: "db-uuid-1234" },
      checkNow,
    );
    expect(afterRevoke.ok).toBe(false);
    if (!afterRevoke.ok) {
      expect(afterRevoke.reason).toBe("license_revoked");
    }
  });

  it("hashes and verifies passwords safely", async () => {
    const hash = await hashPassword("StrongPass!2026");
    expect(await verifyPassword("StrongPass!2026", hash)).toBe(true);
    expect(await verifyPassword("WrongPass!2026", hash)).toBe(false);
  });
});
