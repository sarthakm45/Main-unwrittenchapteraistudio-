import { useCallback, useEffect, useState } from "react";
import {
  LayoutDashboard,
  Users,
  KeyRound,
  Film,
  Sparkles,
  ScrollText,
  LogOut,
  ExternalLink,
  CheckCircle2,
  Circle,
  HardDrive,
} from "lucide-react";
import { api, formatBytes, setAdminBearerToken } from "../lib/api";
import type { AdminDashboardPayload, AdminUser } from "../types/app";
import { AdminAuthGate } from "./AdminAuthGate";
import { StoryVideoManager } from "./StoryVideoManager";
import { ExploreManager } from "./ExploreManager";
import { SessionsPanel } from "./SessionsPanel";
import { AuditPanel } from "./AuditPanel";

type Tab = "dashboard" | "sessions" | "generator" | "story" | "explore" | "audit";

const NAV: { id: Tab; label: string; short: string; icon: typeof LayoutDashboard }[] = [
  { id: "dashboard", label: "Dashboard", short: "Home", icon: LayoutDashboard },
  { id: "sessions", label: "Sessions", short: "Sessions", icon: Users },
  { id: "generator", label: "Password Gen", short: "Passes", icon: KeyRound },
  { id: "story", label: "Story Videos", short: "Videos", icon: Film },
  { id: "explore", label: "Explore Mgr", short: "Explore", icon: Sparkles },
  { id: "audit", label: "Audit History", short: "Audit", icon: ScrollText },
];

export function AdminStudio() {
  const [checking, setChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envConfigured, setEnvConfigured] = useState(false);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [dashboard, setDashboard] = useState<AdminDashboardPayload | null>(null);

  const checkAuth = useCallback(async () => {
    setChecking(true);
    try {
      const res = await api.get<{
        needsSetup: boolean;
        envConfigured: boolean;
        authenticated: boolean;
        admin: AdminUser | null;
      }>("/api/admin/bootstrap-status", "admin");
      setNeedsSetup(res.needsSetup);
      setEnvConfigured(res.envConfigured);
      setAdmin(res.authenticated ? res.admin : null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await api.get<AdminDashboardPayload>("/api/admin/dashboard", "admin");
      setDashboard(res);
    } catch {
      // handled silently on tab change
    }
  }, []);

  useEffect(() => {
    if (admin && tab === "dashboard") {
      void loadDashboard();
    }
  }, [admin, tab, loadDashboard]);

  const logout = async () => {
    try {
      await api.post("/api/admin/logout", {}, "admin");
    } catch {
      // ignore
    }
    setAdminBearerToken(null);
    setAdmin(null);
    void checkAuth();
  };

  if (checking) {
    return (
      <div className="flex h-full items-center justify-center bg-ink text-ivory">
        <p className="eyebrow text-gold/80">Checking administrator access…</p>
      </div>
    );
  }

  if (!admin) {
    return (
      <AdminAuthGate
        needsSetup={needsSetup}
        envConfigured={envConfigured}
        onAuthenticated={(u) => {
          setAdmin(u);
          setNeedsSetup(false);
        }}
      />
    );
  }

  return (
    <div className="flex h-full w-full flex-col bg-ink text-ivory md:flex-row">
      {/* Laptop / Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-ivory/10 bg-night md:flex">
        <div className="border-b border-ivory/10 px-6 py-6">
          <p className="eyebrow text-[0.55rem] text-gold">Permanent Control Center</p>
          <h1 className="serif mt-1.5 text-3xl font-light leading-none">Admin Studio</h1>
        </div>
        <nav className="flex-1 space-y-1 p-3" aria-label="Admin navigation">
          {NAV.map((n) => {
            const Icon = n.icon;
            const active = tab === n.id;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => setTab(n.id)}
                className={`flex min-h-[44px] w-full items-center gap-3 px-4 text-left text-xs tracking-[0.16em] uppercase transition ${
                  active ? "border-l-2 border-gold-soft bg-gold/10 text-gold-soft" : "text-ivory/60 hover:bg-char hover:text-ivory"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" strokeWidth={1.6} />
                {n.label}
              </button>
            );
          })}
        </nav>
        <div className="space-y-2 border-t border-ivory/10 p-4 text-xs">
          <p className="truncate text-ivory/85">{admin.displayName}</p>
          <p className="truncate text-[11px] text-ivory/40">{admin.email}</p>
          <div className="flex gap-2 pt-2">
            <a
              href="/"
              className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 border border-ivory/15 text-[10px] uppercase tracking-[0.14em] text-ivory/70 hover:text-ivory"
            >
              <ExternalLink className="h-3 w-3" /> Visitor
            </a>
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 border border-ivory/15 text-[10px] uppercase tracking-[0.14em] text-ivory/70 hover:border-ember hover:text-[#f0a599]"
            >
              <LogOut className="h-3 w-3" /> Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Main scrollable workspace */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Mobile header */}
        <header className="flex shrink-0 items-center justify-between border-b border-ivory/10 bg-night px-4 py-3 md:hidden">
          <div className="min-w-0">
            <p className="eyebrow text-[0.52rem] text-gold">Admin Studio</p>
            <p className="truncate text-xs text-ivory/60">{admin.displayName}</p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/"
              className="inline-flex min-h-[38px] items-center gap-1 border border-ivory/15 px-2.5 text-[10px] uppercase tracking-[0.12em] text-ivory/75"
            >
              Site
            </a>
            <button
              type="button"
              onClick={() => void logout()}
              className="flex min-h-[38px] min-w-[38px] items-center justify-center border border-ivory/15 text-ivory/70"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 pb-24 pt-6 sm:px-8 sm:py-8">
          <div className="mx-auto max-w-6xl">
            {tab === "dashboard" && (
              <div className="space-y-8">
                <div>
                  <p className="eyebrow text-[0.58rem] text-gold">Overview</p>
                  <h2 className="serif mt-1 text-3xl font-light sm:text-4xl">Control Center</h2>
                  <p className="mt-2 max-w-2xl text-sm text-ivory/55">
                    Admin Studio stays permanently accessible regardless of whether a visitor session has completed and closed.
                  </p>
                </div>

                {/* Stat cards */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {(
                    [
                      ["Active", dashboard?.sessionCounts.active ?? 0, "text-[#a7d9b8]"],
                      ["Created", dashboard?.sessionCounts.created ?? 0, "text-gold-soft"],
                      ["Completed", dashboard?.sessionCounts.completed ?? 0, "text-ivory"],
                      ["Revoked", dashboard?.sessionCounts.revoked ?? 0, "text-[#f0a599]"],
                      ["Expired", dashboard?.sessionCounts.expired ?? 0, "text-ivory/45"],
                    ] as const
                  ).map(([lbl, count, cls]) => (
                    <div key={lbl} className="border border-ivory/10 bg-night p-4">
                      <p className="text-[10px] uppercase tracking-[0.2em] text-ivory/45">{lbl}</p>
                      <p className={`serif mt-2 text-4xl font-light tabular-nums ${cls}`}>{count}</p>
                    </div>
                  ))}
                </div>

                {/* Readiness & Storage */}
                <div className="grid gap-5 lg:grid-cols-2">
                  <section className="border border-ivory/10 bg-night p-5">
                    <h3 className="eyebrow text-[0.6rem] text-gold">Story Mode Readiness (3 Videos)</h3>
                    <ul className="mt-4 space-y-3 text-sm">
                      {(
                        [
                          ["main", "Video 1 · Complete Main Story"],
                          ["yes_ending", "Video 2 · YES Ending"],
                          ["no_ending", "Video 3 · NO Ending"],
                        ] as const
                      ).map(([slot, name]) => {
                        const ready = dashboard?.storySlots[slot];
                        return (
                          <li key={slot} className="flex items-center justify-between gap-2 border-b border-ivory/10 pb-2.5 last:border-b-0">
                            <span className="text-ivory/80">{name}</span>
                            <span className={`inline-flex items-center gap-1.5 text-xs ${ready ? "text-[#a7d9b8]" : "text-ivory/40"}`}>
                              {ready ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
                              {ready ? "Uploaded" : "Missing"}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                    <button
                      type="button"
                      onClick={() => setTab("story")}
                      className="mt-4 min-h-[42px] w-full border border-gold/45 text-xs uppercase tracking-[0.18em] text-gold-soft hover:bg-gold/10"
                    >
                      Open Story Video Manager
                    </button>
                  </section>

                  <section className="border border-ivory/10 bg-night p-5">
                    <h3 className="eyebrow text-[0.6rem] text-gold">Explore &amp; Storage</h3>
                    <div className="mt-4 space-y-3 text-sm">
                      <div className="flex items-center justify-between border-b border-ivory/10 pb-2.5">
                        <span className="text-ivory/80">Explore published / total</span>
                        <span className="tabular-nums text-ivory">
                          {dashboard?.exploreCounts.published ?? 0} / {dashboard?.exploreCounts.total ?? 0}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-b border-ivory/10 pb-2.5">
                        <span className="inline-flex items-center gap-2 text-ivory/80">
                          <HardDrive className="h-3.5 w-3.5 text-gold/75" /> Story media disk
                        </span>
                        <span className="tabular-nums text-ivory/70">{formatBytes(dashboard?.storageBytes.story ?? 0)}</span>
                      </div>
                      <div className="flex items-center justify-between pb-1">
                        <span className="inline-flex items-center gap-2 text-ivory/80">
                          <HardDrive className="h-3.5 w-3.5 text-gold/75" /> Explore assets disk
                        </span>
                        <span className="tabular-nums text-ivory/70">{formatBytes(dashboard?.storageBytes.explore ?? 0)}</span>
                      </div>
                    </div>
                    <p className="mt-4 border-t border-ivory/10 pt-3 text-[11px] leading-relaxed text-ivory/45">
                      {dashboard?.systemInfo.storageNotice}
                    </p>
                  </section>
                </div>

                {/* Quick Actions */}
                <div className="grid gap-3 sm:grid-cols-3">
                  <button
                    type="button"
                    onClick={() => setTab("generator")}
                    className="min-h-[48px] bg-ivory px-4 text-xs uppercase tracking-[0.2em] text-ink hover:bg-gold-soft"
                  >
                    + New Session Password
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("explore")}
                    className="min-h-[48px] border border-gold/50 px-4 text-xs uppercase tracking-[0.2em] text-gold-soft hover:bg-gold/10"
                  >
                    Manage Explore
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("audit")}
                    className="min-h-[48px] border border-ivory/20 px-4 text-xs uppercase tracking-[0.2em] text-ivory/75 hover:border-ivory"
                  >
                    View Audit History
                  </button>
                </div>
              </div>
            )}

            {tab === "sessions" && <SessionsPanel mode="sessions" />}
            {tab === "generator" && <SessionsPanel mode="generator" />}
            {tab === "story" && <StoryVideoManager />}
            {tab === "explore" && <ExploreManager />}
            {tab === "audit" && <AuditPanel />}
          </div>
        </main>

        {/* Mobile bottom navigation bar — optimized for Android phones */}
        <nav
          aria-label="Mobile admin navigation"
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-ivory/15 bg-[#0b0a0e]/98 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
        >
          {NAV.map((n) => {
            const Icon = n.icon;
            const active = tab === n.id;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => setTab(n.id)}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 text-[9px] uppercase tracking-[0.06em] ${
                  active ? "text-gold-soft" : "text-ivory/45"
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={active ? 2 : 1.5} />
                <span className="truncate">{n.short}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
