import crypto from "crypto";
import fs from "fs";
import path from "path";
import { verifyPassword } from "./crypto.js";
import { getSupabaseConfig, loadStoreFromSupabase, scheduleSupabaseSync, syncStoreToSupabaseNow } from "./supabase.js";
import type { AuditEvent, ChapterMilestone, StoreData, ViewingSession } from "./types.js";

export const ROOT_DIR = process.cwd();
export const DATA_DIR = path.resolve(ROOT_DIR, "data");
export const STORE_PATH = path.resolve(DATA_DIR, "store.json");
export const STORAGE_DIR = path.resolve(ROOT_DIR, "storage");
export const STORY_STORAGE_DIR = path.resolve(STORAGE_DIR, "story");
export const EXPLORE_STORAGE_DIR = path.resolve(STORAGE_DIR, "explore");

export function ensureDirs() {
  for (const dir of [DATA_DIR, STORAGE_DIR, STORY_STORAGE_DIR, EXPLORE_STORAGE_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function safeResolveInside(baseDir: string, filename: string): string | null {
  const cleanName = path.basename(filename);
  if (!cleanName || cleanName !== filename || cleanName.includes("\0")) return null;
  const resolved = path.resolve(baseDir, cleanName);
  const baseWithSep = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  if (!resolved.startsWith(baseWithSep)) return null;
  return resolved;
}

export const DEFAULT_CHAPTERS: ChapterMilestone[] = [
  { number: 1, title: "The First Glimpse", timestampSeconds: 0, unlocksExplore: false },
  { number: 2, title: "The Instagram Request", timestampSeconds: 60, unlocksExplore: false },
  { number: 3, title: "The Semester Loop", timestampSeconds: 120, unlocksExplore: false },
  { number: 4, title: "The Navratri Moment", timestampSeconds: 180, unlocksExplore: false },
  { number: 5, title: "The Ganpati Collaboration", timestampSeconds: 240, unlocksExplore: true },
  { number: 6, title: "Little Moments", timestampSeconds: 300, unlocksExplore: false },
  { number: 7, title: "Be My Model", timestampSeconds: 360, unlocksExplore: false },
  { number: 8, title: "The Unwritten Chapter", timestampSeconds: 420, unlocksExplore: false },
  { number: 9, title: "The Fourth Wall", timestampSeconds: 480, unlocksExplore: false },
  { number: 10, title: "The Final Question", timestampSeconds: 540, unlocksExplore: false },
];

function createInitialStore(): StoreData {
  return {
    schemaVersion: 1,
    admins: [],
    adminSessions: [],
    viewingSessions: [],
    story: {
      videos: {
        main: [],
        yes_ending: [],
        no_ending: [],
      },
      decisionMode: "auto_tail",
      decisionTailSeconds: 12,
      decisionTimestampSeconds: null,
      chapters: DEFAULT_CHAPTERS.map((c) => ({ ...c })),
      updatedAt: new Date().toISOString(),
      updatedByAdminId: null,
    },
    exploreExperiences: [],
    auditLogs: [
      {
        id: crypto.randomUUID(),
        actorType: "system",
        actorId: null,
        actorLabel: "System",
        action: "store.initialized",
        entityType: "system",
        entityId: null,
        summary: "Server store initialized with 3-video Story Mode architecture and 10 internal chapter references.",
        createdAt: new Date().toISOString(),
      },
    ],
  };
}

let cachedStore: StoreData | null = null;

export function getStore(): StoreData {
  ensureDirs();
  if (cachedStore) return cachedStore;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, "utf8");
      const parsed = JSON.parse(raw) as StoreData;
      if (parsed && typeof parsed === "object" && parsed.story && Array.isArray(parsed.viewingSessions)) {
        cachedStore = parsed;
        return cachedStore;
      }
    }
  } catch {
    // Fall back to fresh store if corrupted file cannot be parsed
  }
  cachedStore = createInitialStore();
  saveStore();
  return cachedStore;
}

function writeLocalStoreFile(data: StoreData): void {
  ensureDirs();
  const tmpPath = `${STORE_PATH}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmpPath, STORE_PATH);
}

/**
 * Initialize persistent store at server startup.
 * If SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set:
 *   - Hydrates from Supabase PostgreSQL if a snapshot exists (and mirrors locally)
 *   - Seeds Supabase with the current local store if the remote table is empty
 */
export async function initStore(): Promise<{ mode: "supabase" | "local" }> {
  const localData = getStore();
  if (!getSupabaseConfig()) {
    return { mode: "local" };
  }

  const remote = await loadStoreFromSupabase();
  if (remote) {
    cachedStore = remote;
    writeLocalStoreFile(remote);
    return { mode: "supabase" };
  }

  try {
    await syncStoreToSupabaseNow(localData);
    return { mode: "supabase" };
  } catch (err) {
    console.warn(
      `[supabase] Initial seed skipped (${err instanceof Error ? err.message : "unreachable"}). Running on local file store.`,
    );
    return { mode: "local" };
  }
}

export function saveStore(): void {
  ensureDirs();
  if (!cachedStore) return;
  writeLocalStoreFile(cachedStore);
  scheduleSupabaseSync(cachedStore);
}

/** Reload store from disk (useful for tests). */
export function resetStoreCache(): void {
  cachedStore = null;
}

export function appendAudit(event: Omit<AuditEvent, "id" | "createdAt">): AuditEvent {
  const store = getStore();
  const full: AuditEvent = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ...event,
  };
  store.auditLogs.unshift(full);
  if (store.auditLogs.length > 500) {
    store.auditLogs.length = 500;
  }
  return full;
}

/** Sync expired sessions server-side before returning state. */
export function sweepExpiredSessions(): boolean {
  const store = getStore();
  const now = Date.now();
  let changed = false;
  for (const s of store.viewingSessions) {
    if ((s.status === "created" || s.status === "active") && new Date(s.expiresAt).getTime() <= now) {
      s.status = "expired";
      s.visitorTokenHash = null;
      appendAudit({
        actorType: "system",
        actorId: null,
        actorLabel: "System",
        action: "session.expired",
        entityType: "session",
        entityId: s.id,
        summary: `Viewing session "${s.label}" expired automatically.`,
      });
      changed = true;
    }
  }
  // Prune expired admin tokens
  const prevAdminLen = store.adminSessions.length;
  store.adminSessions = store.adminSessions.filter((t) => new Date(t.expiresAt).getTime() > now);
  if (store.adminSessions.length !== prevAdminLen) changed = true;

  if (changed) saveStore();
  return changed;
}

/** Resolve env-configured admins (override claimed fallback when set). */
export function getEnvAdminConfig() {
  const primaryEmail = (process.env.ADMIN_PRIMARY_EMAIL ?? "").trim().toLowerCase();
  const primaryPasscode = (process.env.ADMIN_PRIMARY_PASSCODE ?? "").trim();
  const secondaryEmail = (process.env.ADMIN_SECONDARY_EMAIL ?? "").trim().toLowerCase();
  const secondaryPasscode = (process.env.ADMIN_SECONDARY_PASSCODE ?? "").trim();
  return {
    hasEnvPrimary: Boolean(primaryEmail && primaryPasscode),
    primaryEmail,
    primaryPasscode,
    hasEnvSecondary: Boolean(secondaryEmail && secondaryPasscode),
    secondaryEmail,
    secondaryPasscode,
  };
}

export function needsAdminBootstrap(): boolean {
  const env = getEnvAdminConfig();
  if (env.hasEnvPrimary || env.hasEnvSecondary) return false;
  return getStore().admins.length === 0;
}

export function verifyAdminCredentials(emailInput: string, passwordInput: string): { id: string; email: string; displayName: string; role: "primary" | "secondary" } | null {
  const email = emailInput.trim().toLowerCase();
  const password = passwordInput;
  if (!email || !password) return null;

  const env = getEnvAdminConfig();
  const safeEqual = (a: string, b: string) => {
    const ha = crypto.createHash("sha256").update(a, "utf8").digest();
    const hb = crypto.createHash("sha256").update(b, "utf8").digest();
    return crypto.timingSafeEqual(ha, hb);
  };
  // Configured process.env credentials always take precedence over claimed hashes
  if (env.hasEnvPrimary && email === env.primaryEmail) {
    if (safeEqual(password, env.primaryPasscode)) {
      return { id: "env-primary", email: env.primaryEmail, displayName: "Primary Administrator", role: "primary" };
    }
    return null;
  }
  if (env.hasEnvSecondary && email === env.secondaryEmail) {
    if (safeEqual(password, env.secondaryPasscode)) {
      return { id: "env-secondary", email: env.secondaryEmail, displayName: "Secondary Administrator", role: "secondary" };
    }
    return null;
  }

  const store = getStore();
  const found = store.admins.find((a) => a.email.toLowerCase() === email);
  if (!found) return null;
  if (!verifyPassword(password, found.passwordSalt, found.passwordHash)) return null;
  return { id: found.id, email: found.email, displayName: found.displayName, role: found.role };
}

export function sanitizeViewingSessionForAdmin(s: ViewingSession) {
  return {
    id: s.id,
    label: s.label,
    notes: s.notes,
    status: s.status,
    createdByAdminId: s.createdByAdminId,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    activatedAt: s.activatedAt,
    completedAt: s.completedAt,
    revokedAt: s.revokedAt,
    revokedByAdminId: s.revokedByAdminId,
    lastSeenAt: s.lastSeenAt,
    maxWatchSeconds: s.maxWatchSeconds,
    currentWatchSeconds: s.currentWatchSeconds,
    completedChapters: s.completedChapters,
    exploreUnlocked: s.exploreUnlocked,
    exploreUnlockedAt: s.exploreUnlockedAt,
    decision: s.decision,
    decisionAt: s.decisionAt,
    endingStartedAt: s.endingStartedAt,
    userAgentSummary: s.userAgentSummary,
  };
}

export function summarizeUserAgent(ua: string | undefined): string {
  if (!ua) return "Unknown device";
  const isMobile = /android|iphone|ipad|mobile/i.test(ua);
  const os = /android/i.test(ua)
    ? "Android"
    : /iphone|ipad|ios/i.test(ua)
      ? "iOS"
      : /windows/i.test(ua)
        ? "Windows"
        : /mac os/i.test(ua)
          ? "macOS"
          : /linux/i.test(ua)
            ? "Linux"
            : "Other OS";
  const browser = /edg/i.test(ua)
    ? "Edge"
    : /chrome|crios/i.test(ua)
      ? "Chrome"
      : /safari/i.test(ua)
        ? "Safari"
        : /firefox/i.test(ua)
          ? "Firefox"
          : "Browser";
  return `${os} · ${browser}${isMobile ? " (Mobile)" : " (Desktop)"}`;
}
