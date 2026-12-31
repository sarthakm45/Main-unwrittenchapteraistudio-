import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { createApp } from "../server/app.js";
import { DATA_DIR, EXPLORE_STORAGE_DIR, STORE_PATH, STORY_STORAGE_DIR, resetStoreCache } from "../server/store.js";

let server: http.Server;
let baseUrl = "";
let backupStore: string | null = null;
let hadStore = false;

async function req(
  urlPath: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    cookie?: string;
  } = {},
) {
  const headers: Record<string, string> = {
    "X-Requested-With": "OurUnwrittenChapter",
    ...(options.headers ?? {}),
  };
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  return { status: res.status, text, json: json as Record<string, unknown>, headers: res.headers, setCookies };
}

function mergeCookies(prev: string, setCookies: string[]): string {
  const map = new Map<string, string>();
  for (const part of prev.split(";")) {
    const t = part.trim();
    if (!t) continue;
    const eq = t.indexOf("=");
    if (eq > 0) map.set(t.slice(0, eq), t.slice(eq + 1));
  }
  for (const sc of setCookies) {
    const first = sc.split(";")[0].trim();
    const eq = first.indexOf("=");
    if (eq > 0) {
      const k = first.slice(0, eq);
      const v = first.slice(eq + 1);
      if (!v) map.delete(k);
      else map.set(k, v);
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

describe("Our Unwritten Chapter — Security & End-to-End Flow Tests", () => {
  let adminToken = "";
  let sessionId = "";
  let sessionPassword = "";
  let visitorCookie = "";

  before(async () => {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(STORE_PATH)) {
      hadStore = true;
      backupStore = fs.readFileSync(STORE_PATH, "utf8");
      fs.unlinkSync(STORE_PATH);
    }
    resetStoreCache();

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind test server");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    // Restore original store file cleanly
    if (hadStore && backupStore !== null) {
      fs.writeFileSync(STORE_PATH, backupStore, "utf8");
    } else if (fs.existsSync(STORE_PATH)) {
      fs.unlinkSync(STORE_PATH);
    }
    // Remove dummy test files if any were written
    for (const dir of [STORY_STORAGE_DIR, EXPLORE_STORAGE_DIR]) {
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          if (f.startsWith("test-")) fs.unlinkSync(path.join(dir, f));
        }
      }
    }
    resetStoreCache();
  });

  it("blocks unauthorized admin access before login", async () => {
    const r = await req("/api/admin/dashboard");
    assert.equal(r.status, 401);
  });

  it("completes first-run admin setup and locks bootstrap permanently", async () => {
    const b1 = await req("/api/admin/bootstrap", {
      method: "POST",
      body: {
        primaryEmail: "creator@example.test",
        primaryName: "Creator",
        primaryPassword: "StrongCreatorPassword!2026",
        secondaryEmail: "brother@example.test",
        secondaryName: "Brother",
        secondaryPassword: "StrongBrotherPassword!2026",
      },
    });
    assert.equal(b1.status, 201);
    assert.ok(typeof b1.json.token === "string");
    adminToken = b1.json.token as string;

    // Second bootstrap attempt must fail
    const b2 = await req("/api/admin/bootstrap", {
      method: "POST",
      body: {
        primaryEmail: "attacker@example.test",
        primaryPassword: "AttackerPassword!9999",
      },
    });
    assert.equal(b2.status, 403);
  });

  it("allows secondary admin login with real salted hash verification", async () => {
    const bad = await req("/api/admin/login", {
      method: "POST",
      body: { email: "brother@example.test", password: "wrong" },
    });
    assert.equal(bad.status, 401);

    const ok = await req("/api/admin/login", {
      method: "POST",
      body: { email: "brother@example.test", password: "StrongBrotherPassword!2026" },
    });
    assert.equal(ok.status, 200);
    assert.equal((ok.json.admin as Record<string, unknown>).role, "secondary");
  });

  it("creates a unique single-session password and rejects invalid passwords", async () => {
    const bad = await req("/api/auth/visitor-login", {
      method: "POST",
      body: { password: "NOPE-0000-0000-0000" },
    });
    assert.equal(bad.status, 401);

    const created = await req("/api/admin/sessions", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { label: "Test Viewing", expiresInHours: 24 },
    });
    assert.equal(created.status, 201);
    sessionId = (created.json.session as Record<string, unknown>).id as string;
    sessionPassword = created.json.oneTimePassword as string;
    assert.match(sessionPassword, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  });

  it("activates session once and blocks concurrent password reuse", async () => {
    const login1 = await req("/api/auth/visitor-login", {
      method: "POST",
      body: { password: sessionPassword },
    });
    assert.equal(login1.status, 200);
    assert.equal(login1.json.state, "active");
    visitorCookie = mergeCookies(visitorCookie, login1.setCookies);

    // Concurrent reuse attempt must be rejected with 409
    const login2 = await req("/api/auth/visitor-login", {
      method: "POST",
      body: { password: sessionPassword },
    });
    assert.equal(login2.status, 409);
  });

  it("allows active visitors into Explore immediately while blocking unauthenticated access and tracking story milestones", async () => {
    const unauth = await req("/api/explore");
    assert.equal(unauth.status, 401);

    const open = await req("/api/explore", { cookie: visitorCookie });
    assert.equal(open.status, 200);
    assert.equal(open.json.unlocked, true);

    // Story Mode milestone progress tracking still works
    const p1 = await req("/api/story/progress", {
      method: "POST",
      cookie: visitorCookie,
      body: { currentSeconds: 185 },
    });
    assert.equal(p1.status, 200);
    assert.equal(p1.json.exploreUnlocked, true);

    const p2 = await req("/api/story/progress", {
      method: "POST",
      cookie: visitorCookie,
      body: { currentSeconds: 245 },
    });
    assert.equal(p2.status, 200);
    assert.equal(p2.json.exploreUnlocked, true);
    assert.ok(Array.isArray(p2.json.completedChapters) && p2.json.completedChapters.length >= 5);
  });

  it("serves Admin Explore experiences inside a strict CSP sandbox without cookie access", async () => {
    const created = await req("/api/admin/explore", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        title: "Heart Animation",
        description: "Test handcrafted scene",
        status: "published",
        html: "<div id='x'>hello</div>",
        css: "#x { color: gold; }",
        js: "window.__ok = true;",
      },
    });
    assert.equal(created.status, 201);
    const expId = (created.json.experience as Record<string, unknown>).id as string;

    const unauthSandbox = await req(`/api/explore/sandbox/${expId}`);
    assert.equal(unauthSandbox.status, 403);

    const sandbox = await req(`/api/explore/sandbox/${expId}`, { cookie: visitorCookie });
    assert.equal(sandbox.status, 200);
    const csp = sandbox.headers.get("content-security-policy") ?? "";
    assert.ok(csp.includes("connect-src 'none'"));
    assert.ok(sandbox.text.includes("#x { color: gold; }"));
    assert.ok(sandbox.text.includes("window.__ok = true;"));
    assert.ok(sandbox.text.includes("Object.defineProperty(window,\"localStorage\""));
  });

  it("prevents premature completion before YES/NO decision, records decision once, and enforces permanent closure", async () => {
    // Cannot complete before making decision
    const premature = await req("/api/session/complete", { method: "POST", cookie: visitorCookie });
    assert.equal(premature.status, 409);

    // Record YES decision
    const dec = await req("/api/story/decision", {
      method: "POST",
      cookie: visitorCookie,
      body: { choice: "YES" },
    });
    assert.equal(dec.status, 200);
    assert.equal(dec.json.endingSlot, "yes_ending");

    // NO ending video must be denied (403)
    const wrongEnding = await req("/api/story/video/no_ending", { cookie: visitorCookie });
    assert.equal(wrongEnding.status, 403);

    // Double decision blocked
    const dup = await req("/api/story/decision", {
      method: "POST",
      cookie: visitorCookie,
      body: { choice: "NO" },
    });
    assert.equal(dup.status, 409);

    // Complete session after ending
    const done = await req("/api/session/complete", { method: "POST", cookie: visitorCookie });
    assert.equal(done.status, 200);
    assert.equal(done.json.message, "This Website Has Been Deleted.");
    visitorCookie = mergeCookies(visitorCookie, done.setCookies);

    // Refresh / revisit status must permanently report completed
    const afterRefresh = await req("/api/session/status", { cookie: visitorCookie });
    assert.equal(afterRefresh.status, 200);
    assert.equal(afterRefresh.json.state, "completed");
    assert.equal(afterRefresh.json.message, "This Website Has Been Deleted.");

    // Password reuse after completion must be denied
    const reuse = await req("/api/auth/visitor-login", {
      method: "POST",
      body: { password: sessionPassword },
    });
    assert.equal(reuse.status, 403);

    // Admin Studio MUST remain completely unaffected and accessible
    const dash = await req("/api/admin/dashboard", { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(dash.status, 200);
    const counts = dash.json.sessionCounts as Record<string, number>;
    assert.equal(counts.completed, 1);

    // Confirm audit trail captured key events
    const audit = await req("/api/admin/audit", { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(audit.status, 200);
    assert.ok(Array.isArray(audit.json.logs) && audit.json.logs.length > 0);
    assert.ok(sessionId.length > 0);
  });

  it("blocks revoked session passwords server-side", async () => {
    const created = await req("/api/admin/sessions", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { label: "Revoke Test", expiresInHours: 12 },
    });
    const id = (created.json.session as Record<string, unknown>).id as string;
    const pw = created.json.oneTimePassword as string;

    const rev = await req(`/api/admin/sessions/${id}/revoke`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(rev.status, 200);

    const login = await req("/api/auth/visitor-login", {
      method: "POST",
      body: { password: pw },
    });
    assert.equal(login.status, 403);
    assert.equal(login.json.state, "revoked");
  });
});
