import { useCallback, useEffect, useState } from "react";
import { KeyRound, Copy, Check, Ban, CheckSquare, RefreshCw, ShieldAlert } from "lucide-react";
import { api, formatSeconds } from "../lib/api";
import type { AdminViewingSession, SessionStatus } from "../types/app";

const STATUS_BADGE: Record<SessionStatus, string> = {
  created: "bg-gold/15 text-gold-soft border-gold/40",
  active: "bg-[#233a2d] text-[#a7d9b8] border-[#518a66]",
  completed: "bg-ivory/10 text-ivory/75 border-ivory/25",
  revoked: "bg-ember/15 text-[#f0a599] border-ember/45",
  expired: "bg-ivory/5 text-ivory/40 border-ivory/15",
};

function fmtTime(iso: string | null) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch {
    return iso;
  }
}

export function SessionsPanel({ mode }: { mode: "sessions" | "generator" }) {
  const [sessions, setSessions] = useState<AdminViewingSession[]>([]);
  const [filter, setFilter] = useState<SessionStatus | "all">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Generator state
  const [label, setLabel] = useState("Private Viewing");
  const [notes, setNotes] = useState("");
  const [expiresInHours, setExpiresInHours] = useState(72);
  const [creating, setCreating] = useState(false);
  const [oneTimePass, setOneTimePass] = useState<{ label: string; password: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ sessions: AdminViewingSession[] }>(`/api/admin/sessions?status=${filter}`, "admin");
      setSessions(res.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load sessions.");
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const createSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      const res = await api.post<{ session: AdminViewingSession; oneTimePassword: string }>(
        "/api/admin/sessions",
        {
          label: label.trim() || "Private Viewing",
          notes: notes.trim(),
          expiresInHours: Number(expiresInHours) || 72,
        },
        "admin",
      );
      setOneTimePass({
        label: res.session.label,
        password: res.oneTimePassword,
        expiresAt: res.session.expiresAt,
      });
      setNotes("");
      setSessions((prev) => [res.session, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate session password.");
    } finally {
      setCreating(false);
    }
  };

  const copyPass = async () => {
    if (!oneTimePass) return;
    try {
      await navigator.clipboard.writeText(oneTimePass.password);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const revoke = async (id: string) => {
    setError(null);
    try {
      const res = await api.post<{ session: AdminViewingSession }>(`/api/admin/sessions/${id}/revoke`, {}, "admin");
      setSessions((prev) => prev.map((s) => (s.id === id ? res.session : s)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke session.");
    }
  };

  const closeActive = async (id: string) => {
    setError(null);
    try {
      const res = await api.post<{ session: AdminViewingSession }>(`/api/admin/sessions/${id}/close`, {}, "admin");
      setSessions((prev) => prev.map((s) => (s.id === id ? res.session : s)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close session.");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow text-[0.58rem] text-gold">Single-Session Access Control</p>
        <h2 className="serif mt-1 text-3xl font-light sm:text-4xl">
          {mode === "generator" ? "Password Generator" : "Session Manager"}
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-ivory/55">
          {mode === "generator"
            ? "Create a cryptographically secure single-session pass. The plaintext password is shown once and stored only as a salted hash."
            : "Monitor created, active, completed, revoked, and expired viewing sessions. Revoking or closing takes effect immediately on the server."}
        </p>
      </div>

      {error && (
        <div role="alert" className="border border-ember/50 bg-ember/10 p-3.5 text-sm text-[#f3b0a6]">
          {error}
        </div>
      )}

      {/* Generator Card */}
      <form onSubmit={createSession} className="border border-ivory/10 bg-night p-5 sm:p-6">
        <div className="grid gap-4 md:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-xs text-ivory/65">Session label</span>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={80}
              required
              className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-ivory/65">Expires in (hours)</span>
            <input
              type="number"
              min={1}
              max={2160}
              value={expiresInHours}
              onChange={(e) => setExpiresInHours(Number(e.target.value))}
              className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm tabular-nums text-ivory outline-none focus:border-gold"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-ivory/65">Private note (optional)</span>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={400}
              placeholder="Internal admin note"
              className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={creating}
          className="mt-5 inline-flex min-h-[46px] items-center justify-center gap-2 bg-ivory px-6 text-xs tracking-[0.2em] uppercase text-ink transition hover:bg-gold-soft disabled:opacity-50"
        >
          <KeyRound className="h-4 w-4" />
          {creating ? "Generating…" : "Generate unique session password"}
        </button>

        {oneTimePass && (
          <div className="mt-5 border border-gold/55 bg-gold/10 p-4 sm:p-5">
            <div className="flex items-start gap-2.5 text-xs text-gold-soft">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Copy this password now for <strong>{oneTimePass.label}</strong>. For security, it will never be shown again once you leave this view.
              </p>
            </div>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <code className="block flex-1 break-all border border-gold/40 bg-black/70 px-4 py-3 text-center font-mono text-lg tracking-[0.14em] text-ivory sm:text-xl">
                {oneTimePass.password}
              </code>
              <button
                type="button"
                onClick={() => void copyPass()}
                className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 border border-gold-soft bg-gold-soft px-5 text-xs tracking-[0.18em] uppercase text-ink"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copied" : "Copy password"}
              </button>
            </div>
            <p className="mt-2.5 text-[11px] text-ivory/50">Expires: {fmtTime(oneTimePass.expiresAt)} · Single-use only.</p>
          </div>
        )}
      </form>

      {/* Session List */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {(["all", "created", "active", "completed", "revoked", "expired"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilter(st)}
                className={`min-h-[38px] shrink-0 border px-3 text-[11px] uppercase tracking-[0.14em] ${
                  filter === st ? "border-gold-soft bg-gold/15 text-gold-soft" : "border-ivory/15 text-ivory/55 hover:text-ivory"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex min-h-[38px] items-center gap-1.5 border border-ivory/15 px-3 text-[11px] uppercase tracking-[0.14em] text-ivory/65 hover:text-ivory"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>

        {loading ? (
          <p className="py-8 text-center text-sm text-ivory/50">Loading sessions…</p>
        ) : sessions.length === 0 ? (
          <div className="border border-dashed border-ivory/15 bg-night/50 px-6 py-10 text-center text-sm text-ivory/45">
            No sessions match this filter.
          </div>
        ) : (
          <div className="space-y-3">
            {sessions.map((s) => (
              <article key={s.id} className="border border-ivory/10 bg-night p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="serif text-2xl font-light">{s.label}</h3>
                      <span className={`border px-2 py-0.5 text-[10px] uppercase tracking-[0.16em] ${STATUS_BADGE[s.status]}`}>
                        {s.status}
                      </span>
                      {s.decision && (
                        <span className="border border-gold/40 bg-gold/10 px-2 py-0.5 text-[10px] uppercase tracking-[0.16em] text-gold-soft">
                          Choice: {s.decision}
                        </span>
                      )}
                    </div>
                    {s.notes && <p className="mt-1 text-xs text-ivory/55">{s.notes}</p>}
                  </div>

                  {(s.status === "created" || s.status === "active") && (
                    <div className="flex flex-wrap gap-2">
                      {s.status === "active" && (
                        <button
                          type="button"
                          onClick={() => void closeActive(s.id)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 border border-ivory/25 px-3 text-[11px] uppercase tracking-[0.14em] text-ivory/80 hover:border-ivory"
                        >
                          <CheckSquare className="h-3.5 w-3.5" /> Close session
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void revoke(s.id)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 border border-ember/50 px-3 text-[11px] uppercase tracking-[0.14em] text-[#f0a599] hover:bg-ember/15"
                      >
                        <Ban className="h-3.5 w-3.5" /> Revoke
                      </button>
                    </div>
                  )}
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-ivory/10 pt-3 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.16em] text-ivory/40">Created</dt>
                    <dd className="mt-0.5 text-ivory/75">{fmtTime(s.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.16em] text-ivory/40">Activated</dt>
                    <dd className="mt-0.5 text-ivory/75">{fmtTime(s.activatedAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.16em] text-ivory/40">Completed / Expires</dt>
                    <dd className="mt-0.5 text-ivory/75">{s.completedAt ? fmtTime(s.completedAt) : fmtTime(s.expiresAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.16em] text-ivory/40">Progress / Device</dt>
                    <dd className="mt-0.5 text-ivory/75">
                      {formatSeconds(s.maxWatchSeconds)} · {s.status === "active" ? "Explore open" : s.status}
                    </dd>
                  </div>
                </dl>
                {s.userAgentSummary && (
                  <p className="mt-2 text-[11px] text-ivory/40">Device summary: {s.userAgentSummary}</p>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
