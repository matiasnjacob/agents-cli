import { createHash } from "node:crypto";
import type { AcronisConfig } from "./config.js";

const pageSize = 100;
const maxPages = 10;
const timeoutMs = 10_000;
type RecordFields = Record<string, unknown>;
type Transport = (url: URL, options: RequestInit) => Promise<Response>;
type Collection<T> = { items: T[]; status: "complete" | "partial" | "unavailable"; reason?: string };

export async function fetchAcronisSnapshot(config: AcronisConfig, transport: Transport = fetch) {
  const request = async (path: string, authorization: string, query?: URLSearchParams, form?: URLSearchParams) => {
    const url = new URL(path, config.origin);
    if (query) url.search = query.toString();
    try {
      const response = await transport(url, {
        method: form ? "POST" : "GET",
        headers: { Authorization: authorization, Accept: "application/json" },
        body: form,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new AcronisReadError(`HTTP ${response.status}`);
      }
      return fields(await response.json());
    } catch (error) {
      if (error instanceof AcronisReadError) throw error;
      throw new AcronisReadError("request or response could not be read");
    }
  };

  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
  const auth = await request("/api/2/idp/token", `Basic ${basic}`, undefined, new URLSearchParams({grant_type: "client_credentials"}));
  const token = auth.access_token;
  if (typeof token !== "string" || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
    throw new Error("Acronis did not issue a usable access token.");
  }
  const bearer = `Bearer ${token}`;
  const client = await request(`/api/2/clients/${encodeURIComponent(config.clientId)}`, bearer);
  if (!matchesTenant(client.tenant_id, config.tenantId)) {
    throw new Error("The Acronis API client does not belong to the configured tenant.");
  }

  const startedAt = new Date().toISOString();
  const [devices, alerts] = await Promise.all([
    collect(query => request("/api/resource_management/v4/resource_statuses", bearer, query),
      {tenant_id: config.protectionTenantId, type: "resource.machine"}, item => device(item, config)),
    collect(query => request("/api/alert_manager/v1/alerts", bearer, query),
      {tenant: config.tenantId, show_deleted: "false"}, item => alert(item, config)),
  ]);
  return {
    source: "Acronis Cyber Protect Cloud API",
    tenant: alias("tenant", config.tenantId),
    startedAt,
    exportedAt: new Date().toISOString(),
    scope: "Machine protection status and active alerts for one configured tenant",
    completeness: { devices: devices.status, alerts: alerts.status },
    incompleteReasons: { devices: devices.reason, alerts: alerts.reason },
    devices: devices.items,
    alerts: alerts.items,
  };
}

class AcronisReadError extends Error {}

async function collect<T>(
  read: (query: URLSearchParams) => Promise<RecordFields>,
  filters: Record<string, string>,
  decode: (item: RecordFields) => T,
): Promise<Collection<T>> {
  const items: T[] = [];
  const seen = new Set<string>();
  const query = new URLSearchParams({...filters, limit: String(pageSize)});
  try {
    for (let index = 0; index < maxPages; index++) {
      const page = await read(query);
      if (!Array.isArray(page.items)) throw new AcronisReadError("unexpected collection response");
      items.push(...page.items.map(item => decode(fields(item))));
      const {after, total} = fields(fields(page.paging).cursors);
      if (after === undefined || after === null || after === "") {
        if ((typeof total === "number" && total > items.length) || (!page.paging && page.items.length >= pageSize)) {
          throw new AcronisReadError("pagination metadata is incomplete");
        }
        return {items, status: "complete"};
      }
      if (typeof after !== "string" || !/^[A-Za-z0-9._~+/%=-]{1,2048}$/.test(after) ||
          /^(?:\/|%2f)/i.test(after) || seen.has(after)) {
        throw new AcronisReadError("unexpected continuation cursor");
      }
      seen.add(after);
      query.set("after", after);
    }
    throw new AcronisReadError("page limit reached");
  } catch (error) {
    if (!(error instanceof AcronisReadError)) throw error;
    return {items, status: items.length ? "partial" : "unavailable", reason: error.message};
  }
}

function device(item: RecordFields, config: AcronisConfig) {
  const context = fields(item.context);
  assertTenant(context.tenant_id, config.protectionTenantId);
  const aggregate = fields(item.aggregate);
  const status = code(aggregate.status);
  const withoutPlan = status === "not_protected" || status === "no_policies_applied";
  const plansPresent = typeof aggregate.names === "string" && aggregate.names.trim().length > 0;
  const policies = Array.isArray(item.policies) ? item.policies.map(fields) : [];
  const lastSuccessfulBackup = policies.filter(policy => code(policy.type)?.startsWith("policy.backup."))
    .map(policy => timestamp(policy.last_success_run))
    .filter((date): date is string => date !== undefined).sort().at(-1);
  return {
    id: scopedAlias("device", config.tenantId, context.id),
    protection: withoutPlan ? "unprotected" : status === "ok" ? "protected" : null,
    protectionPlanStatus: status,
    planAssigned: plansPresent ? true : status === "no_policies_applied" ? false : null,
    lastSuccessfulBackup,
    lastSuccessfulAntimalwarePolicyRun: timestamp(policies.find(policy => policy.type === "policy.security.antimalware_protection")?.last_success_run),
  };
}

function alert(item: RecordFields, config: AcronisConfig) {
  const tenant = fields(item.tenant);
  assertTenant(tenant.uuid ?? item.tenantID, config.tenantId);
  // The documented alert example supplies the device UUID in the details fields.
  const detailFields = fields(fields(item.details).fields);
  const deviceId = item.resourceId ?? detailFields["Device ID"];
  return {
    id: scopedAlias("alert", config.tenantId, item.id),
    deviceId: typeof deviceId === "string" && deviceId.trim() ? scopedAlias("device", config.tenantId, deviceId) : undefined,
    type: code(item.type),
    severity: code(item.severity),
    status: "active",
    observedAt: timestamp(item.updatedAt) ?? timestamp(item.createdAt),
  };
}

function fields(value: unknown): RecordFields {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordFields : {};
}

function matchesTenant(value: unknown, tenant: string): boolean {
  return (typeof value === "string" || typeof value === "number") && String(value).toLowerCase() === tenant;
}

function assertTenant(value: unknown, tenant: string): void {
  if (!matchesTenant(value, tenant)) throw new AcronisReadError("response contained a record outside the configured tenant or without tenant scope");
}

function alias(kind: string, value: string): string {
  return `${kind}-${createHash("sha256").update(value.toLowerCase()).digest("hex").slice(0, 16)}`;
}

function scopedAlias(kind: string, tenant: string, id: unknown): string {
  if (typeof id !== "string" || !id.trim()) throw new AcronisReadError("response contained a record without an identifier");
  return alias(kind, `${tenant}:${id.trim()}`);
}

function code(value: unknown): string | undefined {
  return typeof value === "string" && /^[\w.~:-]{1,160}$/.test(value) ? value : undefined;
}

function timestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}
