import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { api } from "../lib/api";
import type { AuditEvent } from "../types/app";

export function AuditPanel() {
  const [logs, setLogs] = useState<AuditEvent[]>([]);
  const [q, setQ] = useState("");
  const [entity, setEntity] = useState("all");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ entity });
      if (q.trim()) params.set("q", q.trim());
      const res = await api.get<{ logs: AuditEvent[] }>(`/api/admin/audit?${params.toString()}`, "admin");
      setLogs(res.logs);
    } finally {
      setLoading(false);
    }
  }, [entity, q]);

  useEffect(() => {
    const id = window.setTimeout(() => void load(), 150);
    return () => window.clearTimeout(id);
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow text-[0.58rem] text-gold">Append-Only History</p>
        <h2 className="serif mt-1 text-3xl font-light sm:text-4xl">Activity &amp; Audit History</h2>
        <p className="mt-2 text-sm text-ivory/55">Tracks session lifecycle, story decisions, media updates, and administrative actions without exposing passwords or invasive tracking.</p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ivory/40" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter activity…"
            className="min-h-[44px] w-full border border-ivory/15 bg-night pl-10 pr-3 text-sm text-ivory outline-none focus:border-gold"
          />
        </div>
        <select
          value={entity}
          onChange={(e) => setEntity(e.target.value)}
          aria-label="Filter by category"
          className="min-h-[44px] border border-ivory/15 bg-night px-3 text-sm text-ivory outline-none focus:border-gold"
        >
          <option value="all">All categories</option>
          <option value="session">Sessions</option>
          <option value="story">Story videos</option>
          <option value="explore">Explore</option>
          <option value="admin">Administrators</option>
          <option value="system">System</option>
        </select>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 border border-ivory/15 px-4 text-xs uppercase tracking-[0.16em] text-ivory/75 hover:text-ivory"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {loading ? (
        <p className="py-10 text-center text-sm text-ivory/50">Loading audit history…</p>
      ) : logs.length === 0 ? (
        <p className="border border-dashed border-ivory/15 py-10 text-center text-sm text-ivory/45">No matching audit records.</p>
      ) : (
        <ul className="divide-y divide-ivory/10 border border-ivory/10 bg-night">
          {logs.map((l) => (
            <li key={l.id} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <div className="min-w-0">
                <p className="text-sm text-ivory/90">{l.summary}</p>
                <p className="mt-1 text-[11px] text-ivory/45">
                  <span className="uppercase tracking-[0.14em] text-gold/80">{l.actorLabel}</span>
                  <span className="mx-2 text-ivory/25">·</span>
                  <span className="font-mono">{l.action}</span>
                </p>
              </div>
              <time className="shrink-0 text-[11px] tabular-nums text-ivory/40">
                {new Date(l.createdAt).toLocaleString()}
              </time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
