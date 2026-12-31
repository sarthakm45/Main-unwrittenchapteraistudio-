import type { StoreData } from "./types.js";

const TABLE_NAME = "ouc_store_snapshot";
const ROW_ID = "primary";
const REQUEST_TIMEOUT_MS = 8_000;

export interface SupabaseConfig {
  url: string;
  serviceRoleKey: string;
  bucket: string;
}

export interface SupabaseBackendStatus {
  configured: boolean;
  connected: boolean;
  host: string | null;
  bucket: string;
  lastSyncedAt: string | null;
  lastError: string | null;
}

let connected = false;
let lastSyncedAt: string | null = null;
let lastError: string | null = null;

// Serialized write queue so rapid updates never overwrite newer state with older snapshots
let activeWrite: Promise<void> | null = null;
let queuedPayload: { config: SupabaseConfig; data: StoreData } | null = null;

export function getSupabaseConfig(): SupabaseConfig | null {
  const rawUrl = (process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET ?? "ouc-media").trim() || "ouc-media";

  if (!rawUrl || !serviceRoleKey) return null;

  try {
    const parsed = new URL(rawUrl);
    const isLocal = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    if (parsed.protocol !== "https:" && !(isLocal && parsed.protocol === "http:")) {
      lastError = "SUPABASE_URL must use https:// (http:// is allowed only for localhost tests).";
      return null;
    }
    return { url: parsed.origin, serviceRoleKey, bucket };
  } catch {
    lastError = "SUPABASE_URL is not a valid URL.";
    return null;
  }
}

export function getSupabaseBackendStatus(): SupabaseBackendStatus {
  const cfg = getSupabaseConfig();
  let host: string | null = null;
  if (cfg) {
    try {
      host = new URL(cfg.url).host;
    } catch {
      host = null;
    }
  }
  return {
    configured: Boolean(cfg),
    connected: Boolean(cfg) && connected,
    host,
    bucket: (process.env.SUPABASE_STORAGE_BUCKET ?? "ouc-media").trim() || "ouc-media",
    lastSyncedAt,
    lastError,
  };
}

function buildHeaders(serviceRoleKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
    ...(extra ?? {}),
  };
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isValidStoreData(value: unknown): value is StoreData {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<StoreData>;
  return Boolean(
    candidate.story &&
      Array.isArray(candidate.viewingSessions) &&
      Array.isArray(candidate.admins) &&
      Array.isArray(candidate.exploreExperiences) &&
      Array.isArray(candidate.auditLogs),
  );
}

/**
 * Load the persisted store snapshot from Supabase PostgreSQL via PostgREST.
 * Returns:
 *   - StoreData if a remote row exists
 *   - null if Supabase is not configured or the table has no row yet
 */
export async function loadStoreFromSupabase(): Promise<StoreData | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;

  const endpoint = `${cfg.url}/rest/v1/${TABLE_NAME}?id=eq.${encodeURIComponent(ROW_ID)}&select=payload,updated_at`;
  try {
    const res = await fetchWithTimeout(endpoint, {
      method: "GET",
      headers: buildHeaders(cfg.serviceRoleKey, { Accept: "application/json" }),
    });
    if (!res.ok) {
      const msg = `Supabase read failed (${res.status}). Ensure migration 001_our_unwritten_chapter.sql has been applied.`;
      lastError = msg;
      connected = false;
      console.warn(`[supabase] ${msg}`);
      return null;
    }
    const rows = (await res.json()) as Array<{ payload?: unknown; updated_at?: string }>;
    connected = true;
    lastError = null;
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (row && isValidStoreData(row.payload)) {
      lastSyncedAt = row.updated_at ?? new Date().toISOString();
      return row.payload;
    }
    return null;
  } catch (err) {
    connected = false;
    lastError = err instanceof Error ? err.message : "Could not reach Supabase.";
    console.warn(`[supabase] Connection failed: ${lastError}`);
    return null;
  }
}

async function writeSnapshot(cfg: SupabaseConfig, data: StoreData): Promise<void> {
  const endpoint = `${cfg.url}/rest/v1/${TABLE_NAME}?on_conflict=id`;
  const body = JSON.stringify([
    {
      id: ROW_ID,
      schema_version: data.schemaVersion || 1,
      payload: data,
      updated_at: new Date().toISOString(),
    },
  ]);

  const res = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers: buildHeaders(cfg.serviceRoleKey, {
      Prefer: "resolution=merge-duplicates,return=minimal",
    }),
    body,
  });

  if (!res.ok) {
    throw new Error(`Supabase write failed (${res.status}).`);
  }
  connected = true;
  lastError = null;
  lastSyncedAt = new Date().toISOString();
}

/**
 * Push a snapshot to Supabase immediately (used during startup seeding and tests).
 * Throws if Supabase rejects the write.
 */
export async function syncStoreToSupabaseNow(data: StoreData): Promise<boolean> {
  const cfg = getSupabaseConfig();
  if (!cfg) return false;
  await writeSnapshot(cfg, data);
  return true;
}

/**
 * Queue an asynchronous, serialized snapshot save to Supabase PostgreSQL.
 * Safe to call inside synchronous saveStore(); rapid mutations are coalesced so
 * the latest state always wins.
 */
export function scheduleSupabaseSync(data: StoreData): void {
  const cfg = getSupabaseConfig();
  if (!cfg) return;

  // Clone snapshot immediately so subsequent mutations don't race mid-serialization
  const snapshot = structuredClone(data);
  queuedPayload = { config: cfg, data: snapshot };

  if (activeWrite) return;

  activeWrite = (async () => {
    try {
      while (queuedPayload) {
        const next = queuedPayload;
        queuedPayload = null;
        try {
          await writeSnapshot(next.config, next.data);
        } catch (err) {
          connected = false;
          lastError = err instanceof Error ? err.message : "Supabase sync failed.";
          console.warn(`[supabase] Sync error: ${lastError}`);
        }
      }
    } finally {
      activeWrite = null;
    }
  })();
}

/** Wait for any queued background Supabase sync to finish (useful for tests/shutdown). */
export async function flushSupabaseSync(): Promise<void> {
  if (activeWrite) {
    await activeWrite;
  }
}

/** Reset runtime sync status (useful for tests). */
export function resetSupabaseStatusForTest(): void {
  connected = false;
  lastSyncedAt = null;
  lastError = null;
  queuedPayload = null;
}
