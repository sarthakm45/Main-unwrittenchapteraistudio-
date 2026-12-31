import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  flushSupabaseSync,
  getSupabaseBackendStatus,
  getSupabaseConfig,
  loadStoreFromSupabase,
  resetSupabaseStatusForTest,
  scheduleSupabaseSync,
  syncStoreToSupabaseNow,
} from "../server/supabase.js";
import type { StoreData } from "../server/types.js";

function makeSampleStore(label = "Sample"): StoreData {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    admins: [],
    adminSessions: [],
    viewingSessions: [
      {
        id: "s1",
        label,
        notes: "",
        passwordSalt: "salt",
        passwordHash: "hash",
        status: "created",
        createdByAdminId: "a1",
        createdAt: now,
        expiresAt: now,
        activatedAt: null,
        completedAt: null,
        revokedAt: null,
        revokedByAdminId: null,
        lastSeenAt: null,
        visitorTokenHash: null,
        maxWatchSeconds: 0,
        currentWatchSeconds: 0,
        completedChapters: [],
        exploreUnlocked: true,
        exploreUnlockedAt: null,
        decision: null,
        decisionAt: null,
        endingStartedAt: null,
        userAgentSummary: null,
      },
    ],
    story: {
      videos: { main: [], yes_ending: [], no_ending: [] },
      decisionMode: "auto_tail",
      decisionTailSeconds: 12,
      decisionTimestampSeconds: null,
      chapters: [],
      updatedAt: now,
      updatedByAdminId: null,
    },
    exploreExperiences: [],
    auditLogs: [],
  };
}

describe("Supabase free-tier backend adapter", () => {
  const origFetch = globalThis.fetch;
  const origUrl = process.env.SUPABASE_URL;
  const origKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetSupabaseStatusForTest();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    if (origUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = origUrl;
    if (origKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = origKey;
    resetSupabaseStatusForTest();
  });

  it("stays disabled cleanly when env vars are missing and rejects insecure remote URLs", () => {
    assert.equal(getSupabaseConfig(), null);
    assert.equal(getSupabaseBackendStatus().configured, false);

    process.env.SUPABASE_URL = "http://insecure.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    assert.equal(getSupabaseConfig(), null);
    assert.ok(getSupabaseBackendStatus().lastError?.includes("https://"));
  });

  it("loads a valid snapshot and never exposes the service role key in status", async () => {
    process.env.SUPABASE_URL = "https://demo-project.supabase.co/";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "super-secret-service-role";
    const remote = makeSampleStore("Hydrated");

    globalThis.fetch = (async (url, init) => {
      assert.equal(
        String(url),
        "https://demo-project.supabase.co/rest/v1/ouc_store_snapshot?id=eq.primary&select=payload,updated_at",
      );
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers.apikey, "super-secret-service-role");
      assert.equal(headers.Authorization, "Bearer super-secret-service-role");
      return new Response(JSON.stringify([{ payload: remote, updated_at: "2026-12-31T00:00:00Z" }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const loaded = await loadStoreFromSupabase();
    assert.equal(loaded?.viewingSessions[0]?.label, "Hydrated");

    const status = getSupabaseBackendStatus();
    assert.equal(status.configured, true);
    assert.equal(status.connected, true);
    assert.equal(status.host, "demo-project.supabase.co");
    assert.ok(!JSON.stringify(status).includes("super-secret-service-role"));
  });

  it("upserts snapshots and coalesces rapid writes so the newest state always wins", async () => {
    process.env.SUPABASE_URL = "https://demo-project.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";

    const sentLabels: string[] = [];
    globalThis.fetch = (async (url, init) => {
      assert.equal(String(url), "https://demo-project.supabase.co/rest/v1/ouc_store_snapshot?on_conflict=id");
      assert.equal(init?.method, "POST");
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers.Prefer, "resolution=merge-duplicates,return=minimal");
      const parsed = JSON.parse(String(init?.body)) as Array<{ payload: StoreData }>;
      sentLabels.push(parsed[0].payload.viewingSessions[0].label);
      await new Promise((r) => setTimeout(r, 15));
      return new Response(null, { status: 201 });
    }) as typeof fetch;

    const ok = await syncStoreToSupabaseNow(makeSampleStore("Initial"));
    assert.equal(ok, true);

    scheduleSupabaseSync(makeSampleStore("Write-1"));
    scheduleSupabaseSync(makeSampleStore("Write-2"));
    scheduleSupabaseSync(makeSampleStore("Final-Write"));
    await flushSupabaseSync();

    assert.equal(sentLabels[0], "Initial");
    assert.equal(sentLabels[sentLabels.length - 1], "Final-Write");
    assert.ok(sentLabels.length <= 3);
  });
});
