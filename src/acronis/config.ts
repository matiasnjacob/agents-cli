import { readFile } from "node:fs/promises";
import { parse } from "dotenv";

export interface AcronisConfig {
  origin: string;
  tenantId: string;
  protectionTenantId: string;
  clientId: string;
  clientSecret: string;
}

export const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function readAcronisConfig(env: NodeJS.ProcessEnv = process.env): Promise<AcronisConfig> {
  let values = env;
  if (env.ACRONIS_PROFILE) {
    try {
      values = parse(await readFile(env.ACRONIS_PROFILE));
    } catch {
      throw new Error("Cannot read the dotenv file selected by ACRONIS_PROFILE.");
    }
  }
  const clientId = required(values, "ACRONIS_CLIENT_ID");
  const clientSecret = required(values, "ACRONIS_CLIENT_SECRET");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(clientId) || /[\r\n\0]/.test(clientSecret)) {
    throw new Error("Invalid ACRONIS_CLIENT_ID or ACRONIS_CLIENT_SECRET format.");
  }
  const tenantId = required(values, "ACRONIS_TENANT_ID").toLowerCase();
  if (!uuidPattern.test(tenantId)) throw new Error("ACRONIS_TENANT_ID must be a tenant UUID.");
  const protectionTenantId = values.ACRONIS_PROTECTION_TENANT_ID?.trim() || tenantId;
  if (!/^\d{1,20}$/.test(protectionTenantId) && protectionTenantId.toLowerCase() !== tenantId) {
    throw new Error("ACRONIS_PROTECTION_TENANT_ID must be the numeric protection ID of the same tenant.");
  }
  const datacenter = required(values, "ACRONIS_DATACENTER_URL");
  const url = URL.canParse(datacenter) ? new URL(datacenter) : undefined;
  if (!url || url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || /[?#]/.test(datacenter)) {
    throw new Error("ACRONIS_DATACENTER_URL must be an HTTPS origin with no path, credentials, query or fragment.");
  }
  return { origin: url.origin, tenantId, protectionTenantId: protectionTenantId.toLowerCase(), clientId, clientSecret };
}

function required(values: NodeJS.ProcessEnv, key: string): string {
  const value = values[key];
  if (!value?.trim()) throw new Error(`Missing ${key}. Set the Acronis shell variables or select a dotenv file with ACRONIS_PROFILE.`);
  return key === "ACRONIS_CLIENT_SECRET" ? value : value.trim();
}
