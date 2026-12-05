import { hasBodyOverLimit } from "../../../../lib/request-limits";
import { requireActiveTenantInTransaction, TenantSuspendedError, TenantDeletedError } from "../../../../lib/tenant-guard";
import { requireManagerActorInTransaction, ManagerMutationAuthorityChangedError } from "../../../../lib/manager-mutation-authorization";
import { ActionError } from "../../../../lib/action-error";
import { NextResponse } from "next/server";
import { db } from "../../../../db";
import { apiKeys } from "../../../../db/schema";
import { validateWorkspaceManager } from "../../../../lib/manager-auth";
import { requireManagerPermission } from "../../../../lib/authorization";
import { generateOdooApiKey } from "../../../../lib/odoo-auth";
import { eq, and, desc, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAuditEvent } from "../../../../lib/audit";
import { deleteApiKeyInTransaction } from "../../../../lib/api-key-deletion";
import { isTenantBillingError, requireTenantBillingAccess } from "../../../../lib/entitlements";
import { logError } from "../../../../lib/log";

const keyInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional(),
}).strict();

export const dynamic = "force-dynamic";

const ODOO_KEY_INVENTORY_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  const manager = await validateWorkspaceManager(req);
  if (!manager) return NextResponse.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401, headers: ODOO_KEY_INVENTORY_HEADERS });
  try { requireManagerPermission(manager, "integrations.read"); } catch { const e = new ActionError("Forbidden", 403, "FORBIDDEN"); return NextResponse.json({ error: e.message, code: e.code, ...(e.details ?? {}) }, { status: e.status, headers: ODOO_KEY_INVENTORY_HEADERS }); }
  try {
    const rows = await db.transaction(async tx => {
      await requireActiveTenantInTransaction(tx, manager.tenantId);
      await requireManagerActorInTransaction(tx, manager, "integrations.read");
      return tx.select({
      id: apiKeys.id,
      name: apiKeys.name,
      description: apiKeys.description,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
      revokedAt: apiKeys.revokedAt,
      readOnlyUntil: apiKeys.readOnlyUntil,
      odooEnabled: apiKeys.odooEnabled,
      odooEnabledRevision: apiKeys.odooEnabledRevision,
      odooEnabledUpdatedAt: apiKeys.odooEnabledUpdatedAt,
      rotationState: sql<"active" | "retiring" | "revoked">`CASE
        WHEN ${apiKeys.revokedAt} IS NOT NULL
          AND ${apiKeys.readOnlyUntil} IS NOT NULL
          AND ${apiKeys.readOnlyUntil} > clock_timestamp()
          THEN 'retiring'
        WHEN ${apiKeys.revokedAt} IS NOT NULL THEN 'revoked'
        ELSE 'active'
      END`,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.tenantId, manager.tenantId), sql`${apiKeys.hashedKey} NOT LIKE 'deleted:%'`))
    .orderBy(desc(apiKeys.createdAt));
    });
    return NextResponse.json(rows, { headers: ODOO_KEY_INVENTORY_HEADERS });
  } catch (error) {
    if (error instanceof ManagerMutationAuthorityChangedError) {
      return NextResponse.json({ error: error.message, code: error.code },
        { status: error.status, headers: ODOO_KEY_INVENTORY_HEADERS });
    }
    if (error instanceof TenantSuspendedError || error instanceof TenantDeletedError) {
      return NextResponse.json({ error: error.message, code: error.code },
        { status: 403, headers: ODOO_KEY_INVENTORY_HEADERS });
    }
    logError("odoo.api_key_inventory_failed", { error: error instanceof Error ? error.message : "unknown" });
    return NextResponse.json({ error: "API key inventory temporarily unavailable", code: "KEY_INVENTORY_UNAVAILABLE" },
      { status: 503, headers: ODOO_KEY_INVENTORY_HEADERS });
  }
}

export async function POST(req: Request) {
  if (hasBodyOverLimit(req, 16 * 1024)) return NextResponse.json({ error: "Request body too large", code: "INVALID_REQUEST" }, { status: 413 });
  const manager = await validateWorkspaceManager(req);
  if (manager) { try { requireManagerPermission(manager, "integrations.manage"); } catch { const e = new ActionError("Forbidden", 403, "FORBIDDEN"); return NextResponse.json({ error: e.message, code: e.code, ...(e.details ?? {}) }, { status: e.status }); } }
  if (!manager) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown = {};
  try { const parsedBody = await req.json(); if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) throw new Error("JSON object required"); body = parsedBody; } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const parsed = keyInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid key settings" }, { status: 400 });
  }
  const name = parsed.data.name ?? "Odoo";
  const description = parsed.data.description?.trim() || null;
  const { raw, hashed, id } = generateOdooApiKey();

  try {
    await db.transaction(async (tx) => {
      await requireActiveTenantInTransaction(tx, manager.tenantId);
      await requireManagerActorInTransaction(tx, manager, "integrations.manage");
      await requireTenantBillingAccess(tx, manager.tenantId);

      await tx.insert(apiKeys).values({
      id,
      name,
      description,
      hashedKey: hashed,
      tenantId: manager.tenantId,
    });
    await writeAuditEvent({
      tenantId: manager.tenantId,
      actorType: manager.userId ? "user" : "system",
      actorId: manager.userId ?? "legacy-manager",
      action: "api_key.created",
      resourceType: "api_key",
      resourceId: id,
      metadata: {},
      }, tx);
    });
  } catch (error) {
    if (error instanceof ManagerMutationAuthorityChangedError) return error.response();
    if (error instanceof TenantSuspendedError || error instanceof TenantDeletedError) return NextResponse.json({ error: error.message }, { status: 403 });
    if (isTenantBillingError(error)) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
    logError("odoo.api_key_create_failed", { error: error instanceof Error ? error.message : "unknown" });
    return NextResponse.json({ error: "Internal server error", code: "INTERNAL_ERROR" }, { status: 500, headers: ODOO_KEY_INVENTORY_HEADERS });
  }
  return NextResponse.json({
    id,
    name,
    description,
    apiKey: raw,
    note: "Copy this key now. The raw key will never be shown again.",
  }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(req: Request) {
  if (hasBodyOverLimit(req, 16 * 1024)) return NextResponse.json({ error: "Request body too large", code: "INVALID_REQUEST" }, { status: 413 });
  const manager = await validateWorkspaceManager(req);
  if (!manager) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try { requireManagerPermission(manager, "integrations.manage"); } catch { return NextResponse.json({ error: "Forbidden" }, { status: 403 }); }
  let body: unknown = {};
  try { const parsedBody = await req.json(); if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) throw new Error("JSON object required"); body = parsedBody; } catch { /* invalid body handled below */ }
  const bodyRecord = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const id = typeof bodyRecord.id === "string" ? bodyRecord.id.trim() : "";
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  try {
  if (bodyRecord.remove === true) {
    const removed = await db.transaction(async (tx) => {
      await requireActiveTenantInTransaction(tx, manager.tenantId);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`api_keys:tenant:${manager.tenantId}`}))`);
      const existing = await tx.select({ id: apiKeys.id }).from(apiKeys)
        .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, manager.tenantId), sql`${apiKeys.hashedKey} NOT LIKE 'deleted:%'`)).for("update");
      if (!existing.length) return null;
      await requireManagerActorInTransaction(tx, manager, "integrations.manage");
      if (!(await deleteApiKeyInTransaction(tx, manager.tenantId, id))) return null;
      await writeAuditEvent({ tenantId: manager.tenantId, actorType: manager.userId ? "user" : "system",
        actorId: manager.userId ?? "legacy-manager", action: "api_key.deleted", resourceType: "api_key", resourceId: id,
        metadata: { credentialDeleted: true, historyReferenceRetained: true } }, tx);
      return id;
    });
    return removed ? NextResponse.json({ id: removed, removed: true }) : NextResponse.json({ error: "API key not found" }, { status: 404 });
  }

  const revoked = await db.transaction(async (tx) => {
    await requireActiveTenantInTransaction(tx, manager.tenantId);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`api_keys:tenant:${manager.tenantId}`}))`);
    const existing = await tx.select({ id: apiKeys.id }).from(apiKeys)
      .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, manager.tenantId), sql`${apiKeys.hashedKey} NOT LIKE 'deleted:%'`)).for("update");
    if (!existing.length) return null;
    await requireManagerActorInTransaction(tx, manager, "integrations.manage");
    const result = await tx.update(apiKeys)
      .set({ revokedAt: sql`clock_timestamp()`, readOnlyUntil: null, odooEnabled: false, odooEnabledRevision: sql`LEAST(${apiKeys.odooEnabledRevision}, 2147483646) + 1`, odooEnabledUpdatedAt: sql`clock_timestamp()` })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, manager.tenantId), sql`${apiKeys.hashedKey} NOT LIKE 'deleted:%'`))
      .returning({ id: apiKeys.id, revokedAt: apiKeys.revokedAt });
    if (!result.length) return null;
    await writeAuditEvent({
      tenantId: manager.tenantId,
      actorType: manager.userId ? "user" : "system",
      actorId: manager.userId ?? "legacy-manager",
      action: "api_key.revoked",
      resourceType: "api_key",
      resourceId: id,
    }, tx);
    return result[0];
  });
  if (!revoked) return NextResponse.json({ error: "API key not found" }, { status: 404 });
  return NextResponse.json(revoked, { status: 200 });
  } catch (error) {
    if (error instanceof ManagerMutationAuthorityChangedError) return error.response();
    if (error instanceof TenantSuspendedError || error instanceof TenantDeletedError) return NextResponse.json({ error: error.message }, { status: 403 });
    logError("odoo.api_key_delete_failed", { error: error instanceof Error ? error.message : "unknown" });
    return NextResponse.json({ error: "Internal server error", code: "INTERNAL_ERROR" }, { status: 500, headers: ODOO_KEY_INVENTORY_HEADERS });
  }
}
