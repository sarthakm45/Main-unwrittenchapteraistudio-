import { useCallback, useEffect, useRef, useState } from "react";
import { Upload, CheckCircle2, Play, Trash2, History, Save, X, AlertCircle } from "lucide-react";
import { api, ApiError, formatBytes, formatSeconds } from "../lib/api";
import type { AdminStoryConfig, ChapterMilestone, StorySlot, StoryVideoVersion } from "../types/app";

const SLOTS: { id: StorySlot; badge: string; title: string; subtitle: string }[] = [
  {
    id: "main",
    badge: "Video 1",
    title: "The Complete Main Story",
    subtitle: "One continuous cinematic film containing all 10 internal chapters. Ends with the YES / NO overlay.",
  },
  {
    id: "yes_ending",
    badge: "Video 2",
    title: "YES Ending",
    subtitle: "Plays only when the visitor selects YES. Leads into the common destruction sequence.",
  },
  {
    id: "no_ending",
    badge: "Video 3",
    title: "NO Ending",
    subtitle: "Plays only when the visitor selects NO. Leads into the common destruction sequence.",
  },
];

function probeVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    const done = (dur: number | null) => {
      URL.revokeObjectURL(url);
      resolve(dur);
    };
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null);
    v.onerror = () => done(null);
    v.src = url;
  });
}

export function StoryVideoManager() {
  const [story, setStory] = useState<AdminStoryConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);

  // Upload state per slot
  const [uploadingSlot, setUploadingSlot] = useState<StorySlot | null>(null);
  const [uploadPct, setUploadPct] = useState(0);
  const abortRef = useRef<(() => void) | null>(null);
  const fileRefs = useRef<Record<StorySlot, HTMLInputElement | null>>({ main: null, yes_ending: null, no_ending: null });

  // Editable Story settings
  const [decisionMode, setDecisionMode] = useState<"auto_tail" | "custom">("auto_tail");
  const [decisionTailSeconds, setDecisionTailSeconds] = useState(12);
  const [decisionTimestampSeconds, setDecisionTimestampSeconds] = useState<string>("");
  const [chapters, setChapters] = useState<ChapterMilestone[]>([]);
  const [savingSettings, setSavingSettings] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ story: AdminStoryConfig }>("/api/admin/story", "admin");
      setStory(res.story);
      setDecisionMode(res.story.decisionMode);
      setDecisionTailSeconds(res.story.decisionTailSeconds);
      setDecisionTimestampSeconds(res.story.decisionTimestampSeconds !== null ? String(res.story.decisionTimestampSeconds) : "");
      setChapters(res.story.chapters);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Story Mode configuration.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUpload = async (slot: StorySlot, file: File) => {
    setError(null);
    setNotice(null);
    setUploadingSlot(slot);
    setUploadPct(0);

    const probedDur = await probeVideoDuration(file);
    const form = new FormData();
    form.append("video", file);
    if (probedDur !== null) form.append("durationSeconds", String(probedDur));

    const { promise, abort } = api.uploadWithProgress<{ version: StoryVideoVersion; story: AdminStoryConfig }>(
      `/api/admin/story/videos/${slot}`,
      form,
      (pct) => setUploadPct(pct),
      "admin",
    );
    abortRef.current = abort;

    try {
      const res = await promise;
      setStory(res.story);
      setPreviewId(res.version.id);
      setNotice(`Uploaded "${res.version.originalName}" to ${slot.replace("_", " ")}. Previous versions are preserved.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Video upload failed.");
    } finally {
      setUploadingSlot(null);
      setUploadPct(0);
      abortRef.current = null;
      const input = fileRefs.current[slot];
      if (input) input.value = "";
    }
  };

  const updateVersion = async (versionId: string, patch: { active?: boolean; verifiedPlayback?: boolean }) => {
    setError(null);
    setNotice(null);
    try {
      const res = await api.patch<{ story: AdminStoryConfig }>(`/api/admin/story/versions/${versionId}`, patch, "admin");
      setStory(res.story);
      setNotice(patch.active ? "Switched active video version." : "Playback verification updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update video version.");
    }
  };

  const deleteVersion = async (versionId: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await api.del<{ story: AdminStoryConfig }>(`/api/admin/story/versions/${versionId}`, "admin");
      setStory(res.story);
      if (previewId === versionId) setPreviewId(null);
      setNotice("Archived video version deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete version.");
    }
  };

  const saveSettings = async () => {
    setSavingSettings(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.put<{ story: AdminStoryConfig }>(
        "/api/admin/story/settings",
        {
          decisionMode,
          decisionTailSeconds: Math.min(30, Math.max(5, Number(decisionTailSeconds) || 12)),
          decisionTimestampSeconds: decisionMode === "custom" && decisionTimestampSeconds !== "" ? Number(decisionTimestampSeconds) : null,
          chapters,
        },
        "admin",
      );
      setStory(res.story);
      setNotice("Saved chapter milestones and YES/NO decision timing.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  if (loading) {
    return <p className="py-12 text-center text-sm text-ivory/50">Loading Story Mode Video Manager…</p>;
  }

  return (
    <div className="space-y-8">
      <div>
        <p className="eyebrow text-[0.58rem] text-gold">Three-Video Architecture</p>
        <h2 className="serif mt-1 text-3xl font-light sm:text-4xl">Story Mode Video Manager</h2>
        <p className="mt-2 max-w-2xl text-sm text-ivory/55">
          Manage the three approved video slots. Replacing a video keeps previous versions archived unless you explicitly delete them. Supported: MP4, WebM (max 500 MB per upload on local server disk — free tiers do not provide unlimited video storage).
        </p>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2.5 border border-ember/50 bg-ember/10 p-3.5 text-sm text-[#f3b0a6]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2.5 border border-gold/40 bg-gold/10 p-3.5 text-sm text-gold-soft">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Video Slots */}
      <div className="grid gap-5 xl:grid-cols-3">
        {SLOTS.map((slot) => {
          const versions = story?.videos[slot.id] ?? [];
          const active = versions.find((v) => v.active) ?? null;
          const isUploading = uploadingSlot === slot.id;

          return (
            <section key={slot.id} className="flex flex-col border border-ivory/10 bg-night p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="eyebrow text-[0.58rem] text-gold">{slot.badge}</span>
                <span className={`text-[10px] tracking-[0.2em] uppercase ${active ? "text-[#9ec28d]" : "text-ivory/35"}`}>
                  {active ? "Active" : "Empty"}
                </span>
              </div>
              <h3 className="serif mt-2 text-2xl font-light">{slot.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-ivory/50">{slot.subtitle}</p>

              {/* Upload control */}
              <div className="mt-4">
                <input
                  ref={(el) => {
                    fileRefs.current[slot.id] = el;
                  }}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/x-m4v,video/ogg"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleUpload(slot.id, file);
                  }}
                />
                {isUploading ? (
                  <div className="space-y-2 border border-gold/30 bg-char p-3">
                    <div className="flex items-center justify-between text-xs text-gold-soft">
                      <span>Uploading… {uploadPct}%</span>
                      <button
                        type="button"
                        onClick={() => abortRef.current?.()}
                        className="inline-flex items-center gap-1 text-ivory/70 hover:text-ivory"
                      >
                        <X className="h-3.5 w-3.5" /> Cancel
                      </button>
                    </div>
                    <div className="h-1.5 w-full bg-ivory/10">
                      <div className="h-full bg-gold-soft transition-all" style={{ width: `${uploadPct}%` }} />
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={uploadingSlot !== null}
                    onClick={() => fileRefs.current[slot.id]?.click()}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 border border-gold/50 bg-char px-4 text-xs tracking-[0.18em] uppercase text-ivory transition hover:border-gold-soft hover:bg-gold/10 disabled:opacity-40"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {active ? "Replace video" : "Upload video"}
                  </button>
                )}
              </div>

              {/* Active summary */}
              {active && (
                <div className="mt-4 border-t border-ivory/10 pt-4 text-xs">
                  <p className="truncate font-medium text-ivory/90" title={active.originalName}>
                    {active.originalName}
                  </p>
                  <p className="mt-1 tabular-nums text-ivory/50">
                    Duration: {formatSeconds(active.durationSeconds)} · {formatBytes(active.sizeBytes)}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewId(previewId === active.id ? null : active.id)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 border border-ivory/20 px-3 text-[11px] uppercase tracking-[0.14em] text-ivory/80 hover:border-ivory/50"
                    >
                      <Play className="h-3 w-3" /> {previewId === active.id ? "Hide preview" : "Preview"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void updateVersion(active.id, { verifiedPlayback: !active.verifiedPlayback })}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 border px-3 text-[11px] uppercase tracking-[0.14em] ${
                        active.verifiedPlayback ? "border-[#7ea66d] text-[#a5cc94]" : "border-ivory/20 text-ivory/60 hover:text-ivory"
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" /> {active.verifiedPlayback ? "Verified" : "Mark verified"}
                    </button>
                  </div>
                </div>
              )}

              {/* Preview player */}
              {active && previewId === active.id && (
                <div className="mt-3 overflow-hidden border border-ivory/15 bg-black">
                  <video
                    src={`/api/admin/story/preview/${active.id}`}
                    controls
                    playsInline
                    preload="metadata"
                    className="aspect-video w-full object-contain"
                  />
                </div>
              )}

              {/* Version history */}
              {versions.length > 1 && (
                <div className="mt-4 border-t border-ivory/10 pt-3">
                  <p className="mb-2 flex items-center gap-1.5 text-[10px] tracking-[0.2em] uppercase text-ivory/45">
                    <History className="h-3 w-3" /> Previous versions ({versions.length - 1})
                  </p>
                  <ul className="space-y-2">
                    {versions
                      .filter((v) => !v.active)
                      .map((v) => (
                        <li key={v.id} className="flex items-center justify-between gap-2 border border-ivory/10 bg-char/60 px-2.5 py-2 text-xs">
                          <div className="min-w-0">
                            <p className="truncate text-ivory/75">{v.label}</p>
                            <p className="text-[10px] text-ivory/40">{formatBytes(v.sizeBytes)}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void updateVersion(v.id, { active: true })}
                              className="min-h-[34px] border border-gold/40 px-2 text-[10px] uppercase text-gold-soft hover:bg-gold/10"
                            >
                              Restore
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteVersion(v.id)}
                              className="flex min-h-[34px] min-w-[34px] items-center justify-center border border-ivory/15 text-ivory/45 hover:border-ember hover:text-[#f0a599]"
                              aria-label="Delete archived version"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* YES/NO Timing & 10 Internal Chapter Milestones */}
      <section className="border border-ivory/10 bg-night p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="eyebrow text-[0.58rem] text-gold">Video 1 Configuration</p>
            <h3 className="serif mt-1 text-2xl font-light">Decision Overlay &amp; 10 Internal Chapters</h3>
          </div>
          <button
            type="button"
            disabled={savingSettings}
            onClick={() => void saveSettings()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 bg-ivory px-5 text-xs tracking-[0.2em] uppercase text-ink transition hover:bg-gold-soft disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {savingSettings ? "Saving…" : "Save settings"}
          </button>
        </div>

        {/* Decision timing */}
        <div className="mt-6 grid gap-4 border-t border-ivory/10 pt-5 md:grid-cols-3">
          <label className="block">
            <span className="mb-1.5 block text-xs text-ivory/65">YES / NO Overlay Trigger</span>
            <select
              value={decisionMode}
              onChange={(e) => setDecisionMode(e.target.value as "auto_tail" | "custom")}
              className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
            >
              <option value="auto_tail">Auto — final seconds of Video 1</option>
              <option value="custom">Custom timestamp (seconds)</option>
            </select>
          </label>
          {decisionMode === "auto_tail" ? (
            <label className="block">
              <span className="mb-1.5 block text-xs text-ivory/65">Seconds before ending (5–30s)</span>
              <input
                type="number"
                min={5}
                max={30}
                value={decisionTailSeconds}
                onChange={(e) => setDecisionTailSeconds(Number(e.target.value))}
                className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm tabular-nums text-ivory outline-none focus:border-gold"
              />
            </label>
          ) : (
            <label className="block">
              <span className="mb-1.5 block text-xs text-ivory/65">Show overlay at (seconds)</span>
              <input
                type="number"
                min={0}
                value={decisionTimestampSeconds}
                onChange={(e) => setDecisionTimestampSeconds(e.target.value)}
                placeholder="e.g. 585"
                className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm tabular-nums text-ivory outline-none focus:border-gold"
              />
            </label>
          )}
        </div>

        {/* 10 internal creative chapter timestamps */}
        <div className="mt-6 border-t border-ivory/10 pt-5">
          <p className="mb-3 text-xs text-ivory/50">
            Internal chapter references inside Video 1 (not separate videos). Mark which milestone unlocks Explore Mode (default: Chapter 5).
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            {chapters.map((ch, idx) => (
              <div key={ch.number} className="flex flex-wrap items-center gap-3 border border-ivory/10 bg-char/60 p-3">
                <span className="serif w-6 text-lg italic text-gold/80">{ch.number}</span>
                <input
                  value={ch.title}
                  onChange={(e) =>
                    setChapters((prev) => prev.map((c, i) => (i === idx ? { ...c, title: e.target.value } : c)))
                  }
                  aria-label={`Chapter ${ch.number} title`}
                  className="min-h-[40px] min-w-[140px] flex-1 border border-ivory/10 bg-night px-2.5 text-sm text-ivory outline-none focus:border-gold"
                />
                <label className="flex items-center gap-1.5 text-[11px] text-ivory/55">
                  <span>s</span>
                  <input
                    type="number"
                    min={0}
                    value={ch.timestampSeconds}
                    onChange={(e) =>
                      setChapters((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, timestampSeconds: Math.max(0, Number(e.target.value) || 0) } : c)),
                      )
                    }
                    className="min-h-[40px] w-20 border border-ivory/10 bg-night px-2 text-xs tabular-nums text-ivory outline-none focus:border-gold"
                  />
                </label>
                <label className="flex min-h-[36px] cursor-pointer items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-ivory/60">
                  <input
                    type="checkbox"
                    checked={ch.unlocksExplore}
                    onChange={(e) =>
                      setChapters((prev) =>
                        prev.map((c, i) => ({
                          ...c,
                          unlocksExplore: i === idx ? e.target.checked : e.target.checked ? false : c.unlocksExplore,
                        })),
                      )
                    }
                    className="accent-[#d9c28c]"
                  />
                  Unlock
                </label>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
