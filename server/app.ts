import crypto from "crypto";
import fs from "fs";
import path from "path";
import express, { type Request, type Response, type NextFunction } from "express";
import cookieParser from "cookie-parser";
import multer from "multer";
import { z } from "zod";
import {
  generateOpaqueToken,
  generateSessionPassword,
  hashPassword,
  hashToken,
  normalizeCodeInput,
  signClosedMarker,
  verifyClosedMarker,
  verifyPassword,
} from "./crypto.js";
import { buildExploreCspHeader, buildExploreSandboxDocument } from "./sandbox.js";
import { getSupabaseBackendStatus } from "./supabase.js";
import {
  EXPLORE_STORAGE_DIR,
  STORY_STORAGE_DIR,
  appendAudit,
  ensureDirs,
  getEnvAdminConfig,
  getStore,
  needsAdminBootstrap,
  safeResolveInside,
  sanitizeViewingSessionForAdmin,
  saveStore,
  summarizeUserAgent,
  sweepExpiredSessions,
  verifyAdminCredentials,
} from "./store.js";
import type {
  AdminRole,
  DecisionChoice,
  ExploreAsset,
  ExploreExperience,
  ExploreStatus,
  StorySlot,
  StoryVideoVersion,
  ViewingSession,
} from "./types.js";

const COOKIE_ADMIN = "ouc_admin";
const COOKIE_VISITOR = "ouc_visitor";
const COOKIE_CLOSED = "ouc_closed";
const ADMIN_SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const DELETED_MESSAGE = "This Website Has Been Deleted.";

const VIDEO_EXT_MAP: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/ogg": ".ogv",
  "video/quicktime": ".mov",
  "video/x-m4v": ".m4v",
};

const ASSET_EXT_MAP: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/webm": ".webm",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "font/woff2": ".woff2",
  "font/woff": ".woff",
};

const SAFE_SLUG = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || `experience-${Date.now()}`;

interface AuthedAdmin {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  tokenHash: string;
}

declare global {
  namespace Express {
    interface Request {
      admin?: AuthedAdmin;
      visitorSession?: ViewingSession;
    }
  }
}

// Simple sliding-window in-memory rate limiter for auth endpoints
const attempts = new Map<string, number[]>();
function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (attempts.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    attempts.set(key, list);
    return false;
  }
  list.push(now);
  attempts.set(key, list);
  return true;
}

function isHttpsRequest(req: Request): boolean {
  const proto = req.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return req.secure;
}

function setAuthCookie(req: Request, res: Response, name: string, value: string, maxAgeMs?: number) {
  const secure = isHttpsRequest(req);
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly"];
  if (typeof maxAgeMs === "number") {
    parts.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`);
  }
  if (secure) {
    parts.push("SameSite=None", "Secure", "Partitioned");
  } else {
    parts.push("SameSite=Lax");
  }
  res.append("Set-Cookie", parts.join("; "));
}

function clearAuthCookie(req: Request, res: Response, name: string) {
  const secure = isHttpsRequest(req);
  const parts = [`${name}=`, "Path=/", "HttpOnly", "Max-Age=0"];
  if (secure) {
    parts.push("SameSite=None", "Secure", "Partitioned");
  } else {
    parts.push("SameSite=Lax");
  }
  res.append("Set-Cookie", parts.join("; "));
}

function getBearerToken(req: Request): string | null {
  const h = req.get("authorization");
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : null;
}

function getAssetOrigin(req: Request): string {
  const proto = isHttpsRequest(req) ? "https" : "http";
  const host = req.get("x-forwarded-host")?.split(",")[0].trim() || req.get("host") || "localhost:3000";
  return `${proto}://${host}`;
}

/** Verify CSRF protections on cookie-authenticated mutating requests. */
function checkCsrf(req: Request, res: Response, next: NextFunction) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  // Bearer-token requests are not vulnerable to ambient cookie CSRF
  if (getBearerToken(req)) return next();
  if (req.get("x-requested-with") === "OurUnwrittenChapter") return next();
  const origin = req.get("origin");
  const expectedHost = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim().toLowerCase();
  if (origin && expectedHost) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost === expectedHost) return next();
    } catch {
      // fall through to 403
    }
  }
  return res.status(403).json({ error: "Request origin could not be verified." });
}

function resolveAdminFromRequest(req: Request): AuthedAdmin | null {
  sweepExpiredSessions();
  const token = getBearerToken(req) || (typeof req.cookies?.[COOKIE_ADMIN] === "string" ? req.cookies[COOKIE_ADMIN] : null);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const store = getStore();
  const session = store.adminSessions.find((s) => s.tokenHash === tokenHash);
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) return null;

  session.lastSeenAt = new Date().toISOString();
  const env = getEnvAdminConfig();
  if (session.adminId === "env-primary" && env.hasEnvPrimary) {
    return { id: "env-primary", email: env.primaryEmail, displayName: "Primary Administrator", role: "primary", tokenHash };
  }
  if (session.adminId === "env-secondary" && env.hasEnvSecondary) {
    return { id: "env-secondary", email: env.secondaryEmail, displayName: "Secondary Administrator", role: "secondary", tokenHash };
  }
  const acct = store.admins.find((a) => a.id === session.adminId);
  if (!acct) return null;
  return { id: acct.id, email: acct.email, displayName: acct.displayName, role: acct.role, tokenHash };
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const admin = resolveAdminFromRequest(req);
  if (!admin) {
    return res.status(401).json({ error: "Administrator authentication is required." });
  }
  req.admin = admin;
  return next();
}

function resolveVisitorFromRequest(req: Request): { session: ViewingSession | null; closedSessionId: string | null } {
  sweepExpiredSessions();
  const token = getBearerToken(req) || (typeof req.cookies?.[COOKIE_VISITOR] === "string" ? req.cookies[COOKIE_VISITOR] : null);
  const closedCookie = typeof req.cookies?.[COOKIE_CLOSED] === "string" ? req.cookies[COOKIE_CLOSED] : undefined;
  const closedSessionId = verifyClosedMarker(closedCookie);
  const store = getStore();

  if (token) {
    const tokenHash = hashToken(token);
    const found = store.viewingSessions.find((s) => s.visitorTokenHash === tokenHash);
    if (found) {
      return { session: found, closedSessionId };
    }
  }
  return { session: null, closedSessionId };
}

function requireActiveVisitor(req: Request, res: Response, next: NextFunction) {
  const { session, closedSessionId } = resolveVisitorFromRequest(req);
  if (!session) {
    if (closedSessionId) {
      return res.status(403).json({ error: DELETED_MESSAGE, state: "completed" });
    }
    return res.status(401).json({ error: "A valid viewing session password is required." });
  }
  if (session.status === "completed") {
    return res.status(403).json({ error: DELETED_MESSAGE, state: "completed" });
  }
  if (session.status === "revoked") {
    return res.status(403).json({ error: "This viewing session has been closed by the administrator.", state: "revoked" });
  }
  if (session.status === "expired") {
    return res.status(403).json({ error: "This viewing session has expired.", state: "expired" });
  }
  if (session.status !== "active") {
    return res.status(401).json({ error: "This viewing session is not active." });
  }
  session.lastSeenAt = new Date().toISOString();
  req.visitorSession = session;
  return next();
}

function streamFileWithRanges(req: Request, res: Response, filePath: string, mimeType: string) {
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: "Media file not found on server storage." });
  }
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (!range) {
    res.setHeader("Content-Length", fileSize);
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match) {
    res.status(416).setHeader("Content-Range", `bytes */${fileSize}`).end();
    return;
  }
  const start = match[1] ? parseInt(match[1], 10) : 0;
  const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : Math.min(start + 4 * 1024 * 1024 - 1, fileSize - 1);
  if (Number.isNaN(start) || Number.isNaN(end) || start >= fileSize || start > end) {
    res.status(416).setHeader("Content-Range", `bytes */${fileSize}`).end();
    return;
  }
  const chunkSize = end - start + 1;
  res.status(206);
  res.setHeader("Content-Range", `bytes ${start}-${end}/${fileSize}`);
  res.setHeader("Content-Length", chunkSize);
  fs.createReadStream(filePath, { start, end }).pipe(res);
}

function getActiveVideo(slot: StorySlot): StoryVideoVersion | null {
  const store = getStore();
  return store.story.videos[slot].find((v) => v.active) ?? null;
}

function serializeStoryPublic() {
  const store = getStore();
  const main = getActiveVideo("main");
  const yes = getActiveVideo("yes_ending");
  const no = getActiveVideo("no_ending");
  return {
    slots: {
      main: main ? { available: true, durationSeconds: main.durationSeconds, mimeType: main.mimeType, updatedAt: main.uploadedAt } : { available: false, durationSeconds: null, mimeType: null, updatedAt: null },
      yes_ending: yes ? { available: true, durationSeconds: yes.durationSeconds, mimeType: yes.mimeType, updatedAt: yes.uploadedAt } : { available: false, durationSeconds: null, mimeType: null, updatedAt: null },
      no_ending: no ? { available: true, durationSeconds: no.durationSeconds, mimeType: no.mimeType, updatedAt: no.uploadedAt } : { available: false, durationSeconds: null, mimeType: null, updatedAt: null },
    },
    decisionMode: store.story.decisionMode,
    decisionTailSeconds: store.story.decisionTailSeconds,
    decisionTimestampSeconds: store.story.decisionTimestampSeconds,
    chapters: store.story.chapters,
  };
}

function serializeVisitorState(session: ViewingSession) {
  return {
    state: session.status,
    sessionId: session.id,
    label: session.label,
    expiresAt: session.expiresAt,
    activatedAt: session.activatedAt,
    completedAt: session.completedAt,
    currentWatchSeconds: session.currentWatchSeconds,
    maxWatchSeconds: session.maxWatchSeconds,
    completedChapters: session.completedChapters,
    exploreUnlocked: session.status === "active",
    decision: session.decision,
    decisionAt: session.decisionAt,
    endingStartedAt: session.endingStartedAt,
  };
}

function getDirSizeBytes(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir)) {
    const fp = path.resolve(dir, entry);
    try {
      const st = fs.statSync(fp);
      if (st.isFile()) total += st.size;
    } catch {
      // ignore missing files
    }
  }
  return total;
}

export function createApp() {
  ensureDirs();
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(cookieParser());
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    // Do NOT set X-Frame-Options because AI Studio preview renders inside an iframe
    next();
  });

  // Larger JSON body limit only for Explore experience HTML/CSS/JS saves
  app.use("/api/admin/explore", express.json({ limit: "4mb" }));
  app.use(express.json({ limit: "256kb" }));
  app.use("/api", checkCsrf);

  // Multer storages
  const videoUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, STORY_STORAGE_DIR),
      filename: (_req, file, cb) => {
        const ext = VIDEO_EXT_MAP[file.mimetype.toLowerCase()];
        if (!ext) return cb(new Error("Unsupported video format. Please upload MP4 or WebM."), "");
        cb(null, `${crypto.randomUUID()}${ext}`);
      },
    }),
    limits: { fileSize: 500 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (VIDEO_EXT_MAP[file.mimetype.toLowerCase()]) cb(null, true);
      else cb(new Error("Unsupported video format. Please upload MP4 or WebM."));
    },
  });

  const exploreUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, EXPLORE_STORAGE_DIR),
      filename: (_req, file, cb) => {
        const ext = ASSET_EXT_MAP[file.mimetype.toLowerCase()];
        if (!ext) return cb(new Error("Unsupported asset format."), "");
        cb(null, `${crypto.randomUUID()}${ext}`);
      },
    }),
    limits: { fileSize: 25 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (ASSET_EXT_MAP[file.mimetype.toLowerCase()]) cb(null, true);
      else cb(new Error("Unsupported asset format. Allowed: PNG, JPG, WebP, GIF, MP3, WAV, OGG, MP4, WebM, WOFF/WOFF2."));
    },
  });

  // ─────────────── HEALTH ───────────────
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, mode: "full-stack", storage: "local-persistent-disk" });
  });

  // ─────────────── VISITOR SESSION & AUTH ───────────────
  app.get("/api/session/status", (req, res) => {
    const { session, closedSessionId } = resolveVisitorFromRequest(req);
    if (!session) {
      if (closedSessionId) {
        return res.json({
          authenticated: false,
          state: "completed",
          message: DELETED_MESSAGE,
        });
      }
      return res.json({
        authenticated: false,
        state: "none",
      });
    }
    if (session.status === "completed") {
      return res.json({
        authenticated: false,
        state: "completed",
        message: DELETED_MESSAGE,
      });
    }
    if (session.status === "revoked") {
      return res.json({
        authenticated: false,
        state: "revoked",
        message: "This viewing session has been closed by the administrator.",
      });
    }
    if (session.status === "expired") {
      return res.json({
        authenticated: false,
        state: "expired",
        message: "This viewing session has expired.",
      });
    }
    session.lastSeenAt = new Date().toISOString();
    saveStore();
    return res.json({
      authenticated: true,
      ...serializeVisitorState(session),
    });
  });

  const visitorLoginSchema = z.object({
    password: z.string().min(4).max(128),
  });

  app.post("/api/auth/visitor-login", (req, res) => {
    const ip = req.ip || "unknown";
    if (!rateLimit(`visitor:${ip}`, 15, 60_000)) {
      return res.status(429).json({ error: "Too many attempts. Please wait a moment and try again." });
    }
    const parsed = visitorLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Please enter the session password provided on your invitation." });
    }

    sweepExpiredSessions();
    const rawCode = normalizeCodeInput(parsed.data.password);
    const store = getStore();

    // Check against all stored single-session password hashes
    const matched = store.viewingSessions.find((s) =>
      verifyPassword(rawCode, s.passwordSalt, s.passwordHash),
    );

    if (!matched) {
      appendAudit({
        actorType: "visitor",
        actorId: null,
        actorLabel: "Visitor",
        action: "session.login_failed",
        entityType: "session",
        entityId: null,
        summary: "Invalid viewing session password attempt.",
      });
      saveStore();
      return res.status(401).json({ error: "That password is not recognized. Please check your invitation and try again." });
    }

    if (matched.status === "completed") {
      setAuthCookie(req, res, COOKIE_CLOSED, signClosedMarker(matched.id), 1000 * 60 * 60 * 24 * 365);
      return res.status(403).json({ error: DELETED_MESSAGE, state: "completed" });
    }
    if (matched.status === "revoked") {
      return res.status(403).json({ error: "This viewing session has been closed by the administrator.", state: "revoked" });
    }
    if (matched.status === "expired") {
      return res.status(403).json({ error: "This viewing session has expired. Ask the administrator for a new one.", state: "expired" });
    }
    if (matched.status === "active") {
      // Reject concurrent reuse of an already-activated single-session password
      appendAudit({
        actorType: "visitor",
        actorId: matched.id,
        actorLabel: matched.label,
        action: "session.reuse_blocked",
        entityType: "session",
        entityId: matched.id,
        summary: `Blocked concurrent reuse attempt for active session "${matched.label}".`,
      });
      saveStore();
      return res.status(409).json({
        error: "This session password is already in use and cannot be reused to start another session.",
        state: "active_elsewhere",
      });
    }

    // Atomic transition: created -> active
    const token = generateOpaqueToken();
    const now = new Date().toISOString();
    matched.status = "active";
    matched.activatedAt = now;
    matched.lastSeenAt = now;
    matched.visitorTokenHash = hashToken(token);
    matched.userAgentSummary = summarizeUserAgent(req.get("user-agent"));

    appendAudit({
      actorType: "visitor",
      actorId: matched.id,
      actorLabel: matched.label,
      action: "session.activated",
      entityType: "session",
      entityId: matched.id,
      summary: `Visitor authenticated and activated session "${matched.label}".`,
    });
    saveStore();

    clearAuthCookie(req, res, COOKIE_CLOSED);
    const maxAgeMs = Math.max(60_000, new Date(matched.expiresAt).getTime() - Date.now());
    setAuthCookie(req, res, COOKIE_VISITOR, token, maxAgeMs);

    return res.json({
      authenticated: true,
      ...serializeVisitorState(matched),
      token,
    });
  });

  app.post("/api/auth/visitor-logout", (req, res) => {
    clearAuthCookie(req, res, COOKIE_VISITOR);
    // Intentionally keep COOKIE_CLOSED if the session was completed so refresh still shows the closed message
    return res.json({ ok: true });
  });

  // ─────────────── VISITOR STORY MODE ───────────────
  app.get("/api/story/config", requireActiveVisitor, (req, res) => {
    const s = req.visitorSession!;
    return res.json({
      story: serializeStoryPublic(),
      progress: serializeVisitorState(s),
    });
  });

  const progressSchema = z.object({
    currentSeconds: z.number().finite().min(0).max(86_400),
    durationSeconds: z.number().finite().min(0).max(86_400).optional(),
  });

  app.post("/api/story/progress", requireActiveVisitor, (req, res) => {
    const parsed = progressSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid progress payload." });
    const s = req.visitorSession!;
    const store = getStore();
    const { currentSeconds } = parsed.data;

    s.currentWatchSeconds = currentSeconds;
    if (currentSeconds > s.maxWatchSeconds) {
      s.maxWatchSeconds = currentSeconds;
    }

    // Track completed internal chapter milestones
    const newlyCompleted: number[] = [];
    for (const ch of store.story.chapters) {
      if (s.maxWatchSeconds >= ch.timestampSeconds && !s.completedChapters.includes(ch.number)) {
        s.completedChapters.push(ch.number);
        newlyCompleted.push(ch.number);
      }
    }
    s.completedChapters.sort((a, b) => a - b);

    // Explore Mode is open immediately for active authenticated sessions (5-chapter lock removed)
    const unlockedNow = !s.exploreUnlocked;
    if (unlockedNow) {
      s.exploreUnlocked = true;
      s.exploreUnlockedAt = new Date().toISOString();
    }

    if (newlyCompleted.length > 0 || unlockedNow || Math.floor(currentSeconds) % 5 === 0) {
      saveStore();
    }

    return res.json({
      currentWatchSeconds: s.currentWatchSeconds,
      maxWatchSeconds: s.maxWatchSeconds,
      completedChapters: s.completedChapters,
      exploreUnlocked: true,
      unlockedNow,
    });
  });

  const decisionSchema = z.object({
    choice: z.enum(["YES", "NO"]),
  });

  app.post("/api/story/decision", requireActiveVisitor, (req, res) => {
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid choice." });
    const s = req.visitorSession!;
    if (s.decision) {
      return res.status(409).json({
        error: "Your decision has already been recorded for this session.",
        decision: s.decision,
      });
    }
    const choice: DecisionChoice = parsed.data.choice;
    const now = new Date().toISOString();
    s.decision = choice;
    s.decisionAt = now;
    s.endingStartedAt = now;

    // Ensure all 10 milestones mark completed on decision
    const store = getStore();
    s.completedChapters = store.story.chapters.map((c) => c.number);
    if (!s.exploreUnlocked) {
      s.exploreUnlocked = true;
      s.exploreUnlockedAt = now;
    }

    appendAudit({
      actorType: "visitor",
      actorId: s.id,
      actorLabel: s.label,
      action: "story.decision_recorded",
      entityType: "session",
      entityId: s.id,
      summary: `Visitor selected ${choice} in session "${s.label}".`,
      metadata: { choice },
    });
    saveStore();

    return res.json({
      decision: s.decision,
      decisionAt: s.decisionAt,
      endingSlot: choice === "YES" ? "yes_ending" : "no_ending",
    });
  });

  // Stream Story Mode videos ONLY to authorized active sessions (with decision enforcement on endings!)
  app.get("/api/story/video/:slot", requireActiveVisitor, (req, res) => {
    const slotParam = req.params.slot;
    if (slotParam !== "main" && slotParam !== "yes_ending" && slotParam !== "no_ending") {
      return res.status(400).json({ error: "Invalid story video slot." });
    }
    const s = req.visitorSession!;
    if (slotParam === "yes_ending" && s.decision !== "YES") {
      return res.status(403).json({ error: "This ending is not unlocked for your session." });
    }
    if (slotParam === "no_ending" && s.decision !== "NO") {
      return res.status(403).json({ error: "This ending is not unlocked for your session." });
    }
    const active = getActiveVideo(slotParam);
    if (!active) {
      return res.status(404).json({ error: "No published video is currently available for this slot." });
    }
    const filePath = safeResolveInside(STORY_STORAGE_DIR, active.filename);
    if (!filePath) return res.status(400).json({ error: "Invalid media reference." });
    return streamFileWithRanges(req, res, filePath, active.mimeType);
  });

  // Backend-enforced permanent session completion after ending video
  app.post("/api/session/complete", requireActiveVisitor, (req, res) => {
    const s = req.visitorSession!;
    if (!s.decision) {
      return res.status(409).json({ error: "Cannot complete session before a story decision is made." });
    }
    const now = new Date().toISOString();
    s.status = "completed";
    s.completedAt = now;
    s.visitorTokenHash = null; // Revoke active token permanently

    appendAudit({
      actorType: "visitor",
      actorId: s.id,
      actorLabel: s.label,
      action: "session.completed",
      entityType: "session",
      entityId: s.id,
      summary: `Session "${s.label}" completed after ${s.decision} ending and destruction sequence. Access permanently revoked.`,
      metadata: { decision: s.decision },
    });
    saveStore();

    clearAuthCookie(req, res, COOKIE_VISITOR);
    setAuthCookie(req, res, COOKIE_CLOSED, signClosedMarker(s.id), 1000 * 60 * 60 * 24 * 365);

    return res.json({
      state: "completed",
      completedAt: now,
      message: DELETED_MESSAGE,
    });
  });

  // ─────────────── VISITOR EXPLORE MODE (ACTIVE SESSION REQUIRED, NO CHAPTER LOCK) ───────────────
  app.get("/api/explore", requireActiveVisitor, (req, res) => {
    const s = req.visitorSession!;
    const store = getStore();
    const published = store.exploreExperiences
      .filter((e) => e.status === "published")
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((e) => ({
        id: e.id,
        slug: e.slug,
        title: e.title,
        description: e.description,
        thumbnailUrl: e.thumbnailAssetId ? `/api/explore/assets/${e.thumbnailAssetId}` : null,
        mobileLayout: e.mobileLayout,
        desktopLayout: e.desktopLayout,
        sandboxUrl: `/api/explore/sandbox/${e.id}`,
      }));

    return res.json({
      unlocked: true,
      completedCount: s.completedChapters.length,
      requiredCount: 0,
      experiences: published,
    });
  });

  // Read-only static assets referenced by sandboxed Explore experiences
  app.get("/api/explore/assets/:assetId", (req, res) => {
    const store = getStore();
    const assetId = req.params.assetId;
    for (const exp of store.exploreExperiences) {
      const asset = exp.assets.find((a) => a.id === assetId);
      if (asset) {
        // Published assets are readable by opaque-origin sandboxed iframe; draft assets require admin auth
        if (exp.status !== "published" && !resolveAdminFromRequest(req)) {
          return res.status(403).json({ error: "Draft asset requires administrator access." });
        }
        const fp = safeResolveInside(EXPLORE_STORAGE_DIR, asset.filename);
        if (!fp || !fs.existsSync(fp)) return res.status(404).json({ error: "Asset not found." });
        res.setHeader("Content-Type", asset.mimeType);
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", exp.status === "published" ? "public, max-age=300" : "private, no-store");
        return fs.createReadStream(fp).pipe(res);
      }
    }
    return res.status(404).json({ error: "Asset not found." });
  });

  // Isolated sandbox HTML document route (serves exact HTML/CSS/JS with strict CSP & zero cookie/API access)
  app.get("/api/explore/sandbox/:id", (req, res) => {
    const store = getStore();
    const exp = store.exploreExperiences.find((e) => e.id === req.params.id);
    if (!exp) return res.status(404).send("Experience not found.");

    const isAdmin = Boolean(resolveAdminFromRequest(req));
    if (!isAdmin) {
      const { session } = resolveVisitorFromRequest(req);
      if (!session || session.status !== "active" || exp.status !== "published") {
        return res.status(403).send("This experience is not currently accessible.");
      }
    }

    const origin = getAssetOrigin(req);
    const html = buildExploreSandboxDocument(exp, origin);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", buildExploreCspHeader(origin));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "private, no-store");
    return res.send(html);
  });

  // ─────────────── ADMIN AUTH & FIRST-RUN BOOTSTRAP ───────────────
  app.get("/api/admin/bootstrap-status", (req, res) => {
    const env = getEnvAdminConfig();
    const admin = resolveAdminFromRequest(req);
    return res.json({
      needsSetup: needsAdminBootstrap(),
      envConfigured: env.hasEnvPrimary || env.hasEnvSecondary,
      authenticated: Boolean(admin),
      admin: admin ? { id: admin.id, email: admin.email, displayName: admin.displayName, role: admin.role } : null,
    });
  });

  const bootstrapSchema = z.object({
    primaryEmail: z.string().email().max(180),
    primaryName: z.string().min(1).max(80).optional(),
    primaryPassword: z.string().min(10, "Use at least 10 characters for the administrator password.").max(128),
    secondaryEmail: z.string().email().max(180).optional().or(z.literal("")),
    secondaryName: z.string().min(1).max(80).optional(),
    secondaryPassword: z.string().min(10).max(128).optional().or(z.literal("")),
  });

  app.post("/api/admin/bootstrap", (req, res) => {
    if (!needsAdminBootstrap()) {
      return res.status(403).json({ error: "Administrator accounts are already configured." });
    }
    const parsed = bootstrapSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid setup details." });
    }
    const store = getStore();
    const now = new Date().toISOString();
    const pHash = hashPassword(parsed.data.primaryPassword);
    const primaryAdmin = {
      id: crypto.randomUUID(),
      email: parsed.data.primaryEmail.trim().toLowerCase(),
      displayName: parsed.data.primaryName?.trim() || "Primary Administrator",
      role: "primary" as const,
      passwordSalt: pHash.salt,
      passwordHash: pHash.hash,
      createdAt: now,
      updatedAt: now,
    };
    store.admins.push(primaryAdmin);

    if (parsed.data.secondaryEmail && parsed.data.secondaryPassword) {
      const sHash = hashPassword(parsed.data.secondaryPassword);
      store.admins.push({
        id: crypto.randomUUID(),
        email: parsed.data.secondaryEmail.trim().toLowerCase(),
        displayName: parsed.data.secondaryName?.trim() || "Secondary Administrator",
        role: "secondary" as const,
        passwordSalt: sHash.salt,
        passwordHash: sHash.hash,
        createdAt: now,
        updatedAt: now,
      });
    }

    const token = generateOpaqueToken();
    store.adminSessions.push({
      id: crypto.randomUUID(),
      adminId: primaryAdmin.id,
      tokenHash: hashToken(token),
      createdAt: now,
      expiresAt: new Date(Date.now() + ADMIN_SESSION_TTL_MS).toISOString(),
      lastSeenAt: now,
    });

    appendAudit({
      actorType: "admin",
      actorId: primaryAdmin.id,
      actorLabel: primaryAdmin.displayName,
      action: "admin.bootstrap_completed",
      entityType: "admin",
      entityId: primaryAdmin.id,
      summary: `Initial administrator setup completed (${store.admins.length} admin account${store.admins.length > 1 ? "s" : ""}).`,
    });
    saveStore();

    setAuthCookie(req, res, COOKIE_ADMIN, token, ADMIN_SESSION_TTL_MS);
    return res.status(201).json({
      token,
      admin: { id: primaryAdmin.id, email: primaryAdmin.email, displayName: primaryAdmin.displayName, role: primaryAdmin.role },
    });
  });

  const adminLoginSchema = z.object({
    email: z.string().email().max(180),
    password: z.string().min(1).max(128),
  });

  app.post("/api/admin/login", (req, res) => {
    const ip = req.ip || "unknown";
    if (!rateLimit(`admin:${ip}`, 10, 60_000)) {
      return res.status(429).json({ error: "Too many login attempts. Please wait a minute." });
    }
    const parsed = adminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Please enter a valid email and password." });
    }
    const verified = verifyAdminCredentials(parsed.data.email, parsed.data.password);
    if (!verified) {
      appendAudit({
        actorType: "system",
        actorId: null,
        actorLabel: "System",
        action: "admin.login_failed",
        entityType: "admin",
        entityId: null,
        summary: `Failed admin sign-in attempt for ${parsed.data.email.toLowerCase()}.`,
      });
      saveStore();
      return res.status(401).json({ error: "Invalid administrator email or password." });
    }

    const token = generateOpaqueToken();
    const now = new Date().toISOString();
    const store = getStore();
    store.adminSessions.push({
      id: crypto.randomUUID(),
      adminId: verified.id,
      tokenHash: hashToken(token),
      createdAt: now,
      expiresAt: new Date(Date.now() + ADMIN_SESSION_TTL_MS).toISOString(),
      lastSeenAt: now,
    });
    appendAudit({
      actorType: "admin",
      actorId: verified.id,
      actorLabel: verified.displayName,
      action: "admin.login_succeeded",
      entityType: "admin",
      entityId: verified.id,
      summary: `${verified.displayName} signed into Admin Studio.`,
    });
    saveStore();

    setAuthCookie(req, res, COOKIE_ADMIN, token, ADMIN_SESSION_TTL_MS);
    return res.json({ token, admin: verified });
  });

  app.post("/api/admin/logout", (req, res) => {
    const admin = resolveAdminFromRequest(req);
    if (admin) {
      const store = getStore();
      store.adminSessions = store.adminSessions.filter((s) => s.tokenHash !== admin.tokenHash);
      saveStore();
    }
    clearAuthCookie(req, res, COOKIE_ADMIN);
    return res.json({ ok: true });
  });

  // ─────────────── ADMIN DASHBOARD & SYSTEM ───────────────
  app.get("/api/admin/dashboard", requireAdmin, (_req, res) => {
    sweepExpiredSessions();
    const store = getStore();
    const counts = {
      created: 0,
      active: 0,
      completed: 0,
      revoked: 0,
      expired: 0,
      total: store.viewingSessions.length,
    };
    for (const s of store.viewingSessions) counts[s.status]++;

    const mainActive = getActiveVideo("main");
    const yesActive = getActiveVideo("yes_ending");
    const noActive = getActiveVideo("no_ending");

    const env = getEnvAdminConfig();

    return res.json({
      sessionCounts: counts,
      storySlots: {
        main: Boolean(mainActive),
        yes_ending: Boolean(yesActive),
        no_ending: Boolean(noActive),
      },
      exploreCounts: {
        total: store.exploreExperiences.length,
        published: store.exploreExperiences.filter((e) => e.status === "published").length,
        draft: store.exploreExperiences.filter((e) => e.status === "draft").length,
        hidden: store.exploreExperiences.filter((e) => e.status === "hidden").length,
      },
      storageBytes: {
        story: getDirSizeBytes(STORY_STORAGE_DIR),
        explore: getDirSizeBytes(EXPLORE_STORAGE_DIR),
      },
      recentSessions: store.viewingSessions.slice(0, 6).map(sanitizeViewingSessionForAdmin),
      recentAudit: store.auditLogs.slice(0, 12),
      systemInfo: (() => {
        const sb = getSupabaseBackendStatus();
        return {
          adminAccountsConfigured: env.hasEnvPrimary || env.hasEnvSecondary ? "environment" : `${store.admins.length} claimed`,
          supabaseConfigured: sb.configured,
          faceApiConfigured: Boolean(process.env.FACE_API_URL || process.env.VITE_FACE_API_URL),
          storageNotice: sb.configured
            ? sb.connected
              ? `Database synced to Supabase PostgreSQL (${sb.host}). Media files remain on local server disk until moved to free-tier object storage (Supabase Storage free tier: 1 GB storage, 50 MB max file).`
              : `Supabase is configured (${sb.host}) but not yet synced: ${sb.lastError ?? "waiting for migration 001_our_unwritten_chapter.sql"}. Falling back to local data/store.json.`
            : "Running on local server file store (data/store.json). To enable free-tier cloud persistence, run supabase/migrations/001_our_unwritten_chapter.sql and set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY on the server.",
        };
      })(),
    });
  });

  // ─────────────── ADMIN ACCOUNTS (2 INTENDED ADMINS) ───────────────
  app.get("/api/admin/accounts", requireAdmin, (_req, res) => {
    const store = getStore();
    const env = getEnvAdminConfig();
    const accounts = store.admins.map((a) => ({
      id: a.id,
      email: a.email,
      displayName: a.displayName,
      role: a.role,
      source: "server-store",
      createdAt: a.createdAt,
    }));
    if (env.hasEnvPrimary) {
      accounts.unshift({ id: "env-primary", email: env.primaryEmail, displayName: "Primary Administrator", role: "primary", source: "env", createdAt: "" });
    }
    if (env.hasEnvSecondary) {
      accounts.push({ id: "env-secondary", email: env.secondaryEmail, displayName: "Secondary Administrator", role: "secondary", source: "env", createdAt: "" });
    }
    return res.json({ accounts });
  });

  const addSecondarySchema = z.object({
    email: z.string().email().max(180),
    displayName: z.string().min(1).max(80),
    password: z.string().min(10).max(128),
  });

  app.post("/api/admin/accounts/secondary", requireAdmin, (req, res) => {
    if (req.admin!.role !== "primary") {
      return res.status(403).json({ error: "Only the primary administrator can configure the secondary admin account." });
    }
    const parsed = addSecondarySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid account details." });
    const store = getStore();
    const email = parsed.data.email.trim().toLowerCase();
    const { salt, hash } = hashPassword(parsed.data.password);
    const now = new Date().toISOString();
    const existing = store.admins.find((a) => a.role === "secondary");
    if (existing) {
      existing.email = email;
      existing.displayName = parsed.data.displayName.trim();
      existing.passwordSalt = salt;
      existing.passwordHash = hash;
      existing.updatedAt = now;
    } else {
      store.admins.push({
        id: crypto.randomUUID(),
        email,
        displayName: parsed.data.displayName.trim(),
        role: "secondary",
        passwordSalt: salt,
        passwordHash: hash,
        createdAt: now,
        updatedAt: now,
      });
    }
    appendAudit({
      actorType: "admin",
      actorId: req.admin!.id,
      actorLabel: req.admin!.displayName,
      action: "admin.secondary_updated",
      entityType: "admin",
      entityId: email,
      summary: `Configured secondary administrator account (${email}).`,
    });
    saveStore();
    return res.json({ ok: true });
  });

  // ─────────────── ADMIN SESSIONS & PASSWORD GENERATOR ───────────────
  app.get("/api/admin/sessions", requireAdmin, (req, res) => {
    sweepExpiredSessions();
    const statusFilter = typeof req.query.status === "string" ? req.query.status : "all";
    const store = getStore();
    const rows = store.viewingSessions
      .filter((s) => (statusFilter === "all" ? true : s.status === statusFilter))
      .map(sanitizeViewingSessionForAdmin);
    return res.json({ sessions: rows });
  });

  const createSessionSchema = z.object({
    label: z.string().min(1).max(80).default("Private Viewing"),
    notes: z.string().max(400).default(""),
    expiresInHours: z.number().finite().min(1).max(24 * 90).default(72),
  });

  app.post("/api/admin/sessions", requireAdmin, (req, res) => {
    const parsed = createSessionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid session options." });

    const plainPassword = generateSessionPassword();
    const { salt, hash } = hashPassword(normalizeCodeInput(plainPassword));
    const now = Date.now();
    const session: ViewingSession = {
      id: crypto.randomUUID(),
      label: parsed.data.label.trim(),
      notes: parsed.data.notes.trim(),
      passwordSalt: salt,
      passwordHash: hash,
      status: "created",
      createdByAdminId: req.admin!.id,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + parsed.data.expiresInHours * 3_600_000).toISOString(),
      activatedAt: null,
      completedAt: null,
      revokedAt: null,
      revokedByAdminId: null,
      lastSeenAt: null,
      visitorTokenHash: null,
      maxWatchSeconds: 0,
      currentWatchSeconds: 0,
      completedChapters: [],
      exploreUnlocked: false,
      exploreUnlockedAt: null,
      decision: null,
      decisionAt: null,
      endingStartedAt: null,
      userAgentSummary: null,
    };

    const store = getStore();
    store.viewingSessions.unshift(session);
    appendAudit({
      actorType: "admin",
      actorId: req.admin!.id,
      actorLabel: req.admin!.displayName,
      action: "session.created",
      entityType: "session",
      entityId: session.id,
      summary: `Created single-session pass "${session.label}" (expires in ${parsed.data.expiresInHours}h).`,
    });
    saveStore();

    // Plaintext password is returned ONCE here and never stored in plaintext
    return res.status(201).json({
      session: sanitizeViewingSessionForAdmin(session),
      oneTimePassword: plainPassword,
    });
  });

  app.post("/api/admin/sessions/:id/revoke", requireAdmin, (req, res) => {
    const store = getStore();
    const s = store.viewingSessions.find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ error: "Session not found." });
    if (s.status === "completed") {
      return res.status(409).json({ error: "Session is already permanently completed." });
    }
    s.status = "revoked";
    s.revokedAt = new Date().toISOString();
    s.revokedByAdminId = req.admin!.id;
    s.visitorTokenHash = null;

    appendAudit({
      actorType: "admin",
      actorId: req.admin!.id,
      actorLabel: req.admin!.displayName,
      action: "session.revoked",
      entityType: "session",
      entityId: s.id,
      summary: `Revoked viewing session "${s.label}".`,
    });
    saveStore();
    return res.json({ session: sanitizeViewingSessionForAdmin(s) });
  });

  app.post("/api/admin/sessions/:id/close", requireAdmin, (req, res) => {
    const store = getStore();
    const s = store.viewingSessions.find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ error: "Session not found." });
    s.status = "completed";
    s.completedAt = new Date().toISOString();
    s.visitorTokenHash = null;

    appendAudit({
      actorType: "admin",
      actorId: req.admin!.id,
      actorLabel: req.admin!.displayName,
      action: "session.closed_by_admin",
      entityType: "session",
      entityId: s.id,
      summary: `Manually closed active session "${s.label}".`,
    });
    saveStore();
    return res.json({ session: sanitizeViewingSessionForAdmin(s) });
  });

  // ─────────────── ADMIN STORY MODE VIDEO MANAGER (3 SLOTS ONLY) ───────────────
  app.get("/api/admin/story", requireAdmin, (_req, res) => {
    return res.json({ story: getStore().story });
  });

  app.post("/api/admin/story/videos/:slot", requireAdmin, (req, res) => {
    const slotParam = req.params.slot;
    if (slotParam !== "main" && slotParam !== "yes_ending" && slotParam !== "no_ending") {
      return res.status(400).json({ error: "Invalid slot. Allowed: main, yes_ending, no_ending." });
    }
    videoUpload.single("video")(req, res, (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : "Upload failed.";
        return res.status(400).json({ error: msg });
      }
      if (!req.file) return res.status(400).json({ error: "No video file received." });

      const rawDur = req.body?.durationSeconds;
      const durationSeconds = rawDur !== undefined && rawDur !== "" && Number.isFinite(Number(rawDur)) && Number(rawDur) > 0
        ? Math.round(Number(rawDur) * 100) / 100
        : null;
      const label = typeof req.body?.label === "string" ? req.body.label.trim().slice(0, 80) : "";

      const store = getStore();
      // Preserve previous versions — simply mark them inactive!
      for (const prev of store.story.videos[slotParam]) {
        prev.active = false;
      }

      const version: StoryVideoVersion = {
        id: crypto.randomUUID(),
        slot: slotParam,
        filename: req.file.filename,
        originalName: path.basename(req.file.originalname).slice(0, 160),
        mimeType: req.file.mimetype.toLowerCase(),
        sizeBytes: req.file.size,
        durationSeconds,
        verifiedPlayback: false,
        uploadedByAdminId: req.admin!.id,
        uploadedAt: new Date().toISOString(),
        active: true,
        label: label || `Version ${store.story.videos[slotParam].length + 1}`,
      };
      store.story.videos[slotParam].unshift(version);
      store.story.updatedAt = new Date().toISOString();
      store.story.updatedByAdminId = req.admin!.id;

      appendAudit({
        actorType: "admin",
        actorId: req.admin!.id,
        actorLabel: req.admin!.displayName,
        action: "story.video_uploaded",
        entityType: "story",
        entityId: version.id,
        summary: `Uploaded ${slotParam} video (${version.originalName}, ${(version.sizeBytes / 1024 / 1024).toFixed(1)} MB). Previous versions preserved.`,
      });
      saveStore();
      return res.status(201).json({ version, story: store.story });
    });
  });

  app.get("/api/admin/story/preview/:versionId", requireAdmin, (req, res) => {
    const store = getStore();
    for (const slot of ["main", "yes_ending", "no_ending"] as StorySlot[]) {
      const v = store.story.videos[slot].find((x) => x.id === req.params.versionId);
      if (v) {
        const fp = safeResolveInside(STORY_STORAGE_DIR, v.filename);
        if (!fp) return res.status(400).json({ error: "Invalid file path." });
        return streamFileWithRanges(req, res, fp, v.mimeType);
      }
    }
    return res.status(404).json({ error: "Video version not found." });
  });

  app.patch("/api/admin/story/versions/:versionId", requireAdmin, (req, res) => {
    const schema = z.object({
      active: z.boolean().optional(),
      verifiedPlayback: z.boolean().optional(),
      durationSeconds: z.number().finite().positive().max(86_400).optional(),
      label: z.string().min(1).max(80).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid update payload." });

    const store = getStore();
    for (const slot of ["main", "yes_ending", "no_ending"] as StorySlot[]) {
      const v = store.story.videos[slot].find((x) => x.id === req.params.versionId);
      if (v) {
        if (parsed.data.active === true) {
          for (const other of store.story.videos[slot]) other.active = false;
          v.active = true;
        }
        if (typeof parsed.data.verifiedPlayback === "boolean") v.verifiedPlayback = parsed.data.verifiedPlayback;
        if (typeof parsed.data.durationSeconds === "number") v.durationSeconds = Math.round(parsed.data.durationSeconds * 100) / 100;
        if (typeof parsed.data.label === "string") v.label = parsed.data.label.trim();
        store.story.updatedAt = new Date().toISOString();
        store.story.updatedByAdminId = req.admin!.id;
        appendAudit({
          actorType: "admin",
          actorId: req.admin!.id,
          actorLabel: req.admin!.displayName,
          action: "story.video_updated",
          entityType: "story",
          entityId: v.id,
          summary: `Updated ${slot} video "${v.label}"${parsed.data.active ? " (set active)" : ""}.`,
        });
        saveStore();
        return res.json({ version: v, story: store.story });
      }
    }
    return res.status(404).json({ error: "Video version not found." });
  });

  app.delete("/api/admin/story/versions/:versionId", requireAdmin, (req, res) => {
    const store = getStore();
    for (const slot of ["main", "yes_ending", "no_ending"] as StorySlot[]) {
      const idx = store.story.videos[slot].findIndex((x) => x.id === req.params.versionId);
      if (idx !== -1) {
        const target = store.story.videos[slot][idx];
        if (target.active) {
          return res.status(409).json({ error: "Cannot delete the currently active video version. Switch active version first." });
        }
        store.story.videos[slot].splice(idx, 1);
        const fp = safeResolveInside(STORY_STORAGE_DIR, target.filename);
        if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
        appendAudit({
          actorType: "admin",
          actorId: req.admin!.id,
          actorLabel: req.admin!.displayName,
          action: "story.video_deleted",
          entityType: "story",
          entityId: target.id,
          summary: `Explicitly deleted archived ${slot} video "${target.label}".`,
        });
        saveStore();
        return res.json({ story: store.story });
      }
    }
    return res.status(404).json({ error: "Video version not found." });
  });

  const storySettingsSchema = z.object({
    decisionMode: z.enum(["auto_tail", "custom"]),
    decisionTailSeconds: z.number().finite().min(5).max(30),
    decisionTimestampSeconds: z.number().finite().min(0).max(86_400).nullable(),
    chapters: z
      .array(
        z.object({
          number: z.number().int().min(1).max(10),
          title: z.string().min(1).max(100),
          timestampSeconds: z.number().finite().min(0).max(86_400),
          unlocksExplore: z.boolean(),
        }),
      )
      .length(10),
  });

  app.put("/api/admin/story/settings", requireAdmin, (req, res) => {
    const parsed = storySettingsSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid story settings." });

    const store = getStore();
    store.story.decisionMode = parsed.data.decisionMode;
    store.story.decisionTailSeconds = parsed.data.decisionTailSeconds;
    store.story.decisionTimestampSeconds = parsed.data.decisionTimestampSeconds;
    store.story.chapters = parsed.data.chapters.sort((a, b) => a.number - b.number);
    store.story.updatedAt = new Date().toISOString();
    store.story.updatedByAdminId = req.admin!.id;

    appendAudit({
      actorType: "admin",
      actorId: req.admin!.id,
      actorLabel: req.admin!.displayName,
      action: "story.settings_saved",
      entityType: "story",
      entityId: "config",
      summary: "Updated Story Mode internal chapter milestones and YES/NO decision timing.",
    });
    saveStore();
    return res.json({ story: store.story });
  });

  // ─────────────── ADMIN EXPLORE MANAGER ───────────────
  app.get("/api/admin/explore", requireAdmin, (_req, res) => {
    const list = [...getStore().exploreExperiences].sort((a, b) => a.displayOrder - b.displayOrder);
    return res.json({ experiences: list });
  });

  const exploreUpsertSchema = z.object({
    title: z.string().min(1).max(120),
    description: z.string().max(500).default(""),
    status: z.enum(["draft", "published", "hidden"]).default("draft"),
    html: z.string().max(3_000_000).default(""),
    css: z.string().max(500_000).default(""),
    js: z.string().max(500_000).default(""),
    mobileLayout: z.string().max(1000).default("Full viewport, touch responsive"),
    desktopLayout: z.string().max(1000).default("Full viewport, pointer responsive"),
    animationConfig: z.string().max(50_000).default(""),
  });

  app.post("/api/admin/explore", requireAdmin, (req, res) => {
    const parsed = exploreUpsertSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid experience payload." });

    const store = getStore();
    const now = new Date().toISOString();
    const maxOrder = store.exploreExperiences.reduce((m, e) => Math.max(m, e.displayOrder), 0);
    const exp: ExploreExperience = {
      id: crypto.randomUUID(),
      slug: SAFE_SLUG(parsed.data.title),
      title: parsed.data.title.trim(),
      description: parsed.data.description.trim(),
      status: parsed.data.status,
      displayOrder: maxOrder + 1,
      thumbnailAssetId: null,
      html: parsed.data.html,
      css: parsed.data.css,
      js: parsed.data.js,
      mobileLayout: parsed.data.mobileLayout,
      desktopLayout: parsed.data.desktopLayout,
      animationConfig: parsed.data.animationConfig,
      assets: [],
      createdByAdminId: req.admin!.id,
      createdAt: now,
      updatedAt: now,
      publishedAt: parsed.data.status === "published" ? now : null,
    };
    store.exploreExperiences.push(exp);
    appendAudit({
      actorType: "admin",
      actorId: req.admin!.id,
      actorLabel: req.admin!.displayName,
      action: "explore.created",
      entityType: "explore",
      entityId: exp.id,
      summary: `Created Explore experience "${exp.title}" (${exp.status}).`,
    });
    saveStore();
    return res.status(201).json({ experience: exp });
  });

  app.put("/api/admin/explore/:id", requireAdmin, (req, res) => {
    const parsed = exploreUpsertSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid experience payload." });

    const store = getStore();
    const exp = store.exploreExperiences.find((e) => e.id === req.params.id);
    if (!exp) return res.status(404).json({ error: "Experience not found." });

    const now = new Date().toISOString();
    exp.title = parsed.data.title.trim();
    exp.slug = SAFE_SLUG(exp.title);
    exp.description = parsed.data.description.trim();
    exp.status = parsed.data.status as ExploreStatus;
    exp.html = parsed.data.html;
    exp.css = parsed.data.css;
    exp.js = parsed.data.js;
    exp.mobileLayout = parsed.data.mobileLayout;
    exp.desktopLayout = parsed.data.desktopLayout;
    exp.animationConfig = parsed.data.animationConfig;
    exp.updatedAt = now;
    if (exp.status === "published" && !exp.publishedAt) exp.publishedAt = now;

    appendAudit({
      actorType: "admin",
      actorId: req.admin!.id,
      actorLabel: req.admin!.displayName,
      action: "explore.updated",
      entityType: "explore",
      entityId: exp.id,
      summary: `Updated Explore experience "${exp.title}" (${exp.status}).`,
    });
    saveStore();
    return res.json({ experience: exp });
  });

  app.post("/api/admin/explore/reorder", requireAdmin, (req, res) => {
    const schema = z.object({ orderedIds: z.array(z.string()).min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid order list." });

    const store = getStore();
    parsed.data.orderedIds.forEach((id, idx) => {
      const exp = store.exploreExperiences.find((e) => e.id === id);
      if (exp) exp.displayOrder = idx + 1;
    });
    appendAudit({
      actorType: "admin",
      actorId: req.admin!.id,
      actorLabel: req.admin!.displayName,
      action: "explore.reordered",
      entityType: "explore",
      entityId: null,
      summary: "Reordered Explore experiences.",
    });
    saveStore();
    return res.json({
      experiences: [...store.exploreExperiences].sort((a, b) => a.displayOrder - b.displayOrder),
    });
  });

  app.post("/api/admin/explore/:id/assets", requireAdmin, (req, res) => {
    const store = getStore();
    const exp = store.exploreExperiences.find((e) => e.id === req.params.id);
    if (!exp) return res.status(404).json({ error: "Experience not found." });

    exploreUpload.single("file")(req, res, (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : "Asset upload failed.";
        return res.status(400).json({ error: msg });
      }
      if (!req.file) return res.status(400).json({ error: "No file received." });

      const kind = req.body?.kind === "thumbnail" ? "thumbnail" : "asset";
      const asset: ExploreAsset = {
        id: crypto.randomUUID(),
        experienceId: exp.id,
        filename: req.file.filename,
        originalName: path.basename(req.file.originalname).slice(0, 160),
        mimeType: req.file.mimetype.toLowerCase(),
        sizeBytes: req.file.size,
        uploadedAt: new Date().toISOString(),
        kind,
      };
      exp.assets.push(asset);
      if (kind === "thumbnail") {
        exp.thumbnailAssetId = asset.id;
      }
      exp.updatedAt = new Date().toISOString();

      appendAudit({
        actorType: "admin",
        actorId: req.admin!.id,
        actorLabel: req.admin!.displayName,
        action: "explore.asset_uploaded",
        entityType: "explore",
        entityId: exp.id,
        summary: `Uploaded ${kind} "${asset.originalName}" to "${exp.title}".`,
      });
      saveStore();
      return res.status(201).json({
        asset,
        url: `/api/explore/assets/${asset.id}`,
        experience: exp,
      });
    });
  });

  app.delete("/api/admin/explore/:id/assets/:assetId", requireAdmin, (req, res) => {
    const store = getStore();
    const exp = store.exploreExperiences.find((e) => e.id === req.params.id);
    if (!exp) return res.status(404).json({ error: "Experience not found." });
    const idx = exp.assets.findIndex((a) => a.id === req.params.assetId);
    if (idx === -1) return res.status(404).json({ error: "Asset not found." });
    const [removed] = exp.assets.splice(idx, 1);
    if (exp.thumbnailAssetId === removed.id) exp.thumbnailAssetId = null;
    const fp = safeResolveInside(EXPLORE_STORAGE_DIR, removed.filename);
    if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
    saveStore();
    return res.json({ experience: exp });
  });

  app.delete("/api/admin/explore/:id", requireAdmin, (req, res) => {
    const store = getStore();
    const idx = store.exploreExperiences.findIndex((e) => e.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Experience not found." });
    const [removed] = store.exploreExperiences.splice(idx, 1);
    for (const a of removed.assets) {
      const fp = safeResolveInside(EXPLORE_STORAGE_DIR, a.filename);
      if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
    }
    appendAudit({
      actorType: "admin",
      actorId: req.admin!.id,
      actorLabel: req.admin!.displayName,
      action: "explore.deleted",
      entityType: "explore",
      entityId: removed.id,
      summary: `Deleted Explore experience "${removed.title}".`,
    });
    saveStore();
    return res.json({ ok: true });
  });

  // ─────────────── ADMIN AUDIT LOGS ───────────────
  app.get("/api/admin/audit", requireAdmin, (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const entity = typeof req.query.entity === "string" ? req.query.entity : "all";
    const logs = getStore().auditLogs.filter((l) => {
      if (entity !== "all" && l.entityType !== entity) return false;
      if (q) {
        return (
          l.summary.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          l.actorLabel.toLowerCase().includes(q)
        );
      }
      return true;
    });
    return res.json({ logs });
  });

  // Friendly API error boundary (no stack traces leaked!)
  app.use("/api", (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = typeof err === "object" && err && "status" in err && typeof err.status === "number" ? err.status : 500;
    const message = err instanceof Error && status < 500 ? err.message : "An unexpected server error occurred.";
    res.status(status).json({ error: message });
  });

  return app;
}
