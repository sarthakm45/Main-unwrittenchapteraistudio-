import { useCallback, useEffect, useRef, useState } from "react";
import {
  Plus,
  ArrowUp,
  ArrowDown,
  Eye,
  Save,
  Trash2,
  Upload,
  Copy,
  Check,
  Smartphone,
  Monitor,
  EyeOff,
  X,
} from "lucide-react";
import { api, formatBytes } from "../lib/api";
import type { AdminExploreExperience, ExploreStatus } from "../types/app";

type CodeTab = "details" | "html" | "css" | "js" | "assets";

interface DraftForm {
  id: string | null;
  title: string;
  description: string;
  status: ExploreStatus;
  html: string;
  css: string;
  js: string;
  mobileLayout: string;
  desktopLayout: string;
  animationConfig: string;
}

const EMPTY_DRAFT: DraftForm = {
  id: null,
  title: "",
  description: "",
  status: "draft",
  html: "",
  css: "",
  js: "",
  mobileLayout: "Full viewport, touch responsive",
  desktopLayout: "Full viewport, pointer responsive",
  animationConfig: "",
};

export function ExploreManager() {
  const [items, setItems] = useState<AdminExploreExperience[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editing, setEditing] = useState<DraftForm | null>(null);
  const [tab, setTab] = useState<CodeTab>("details");
  const [saving, setSaving] = useState(false);
  const [previewExp, setPreviewExp] = useState<AdminExploreExperience | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<"mobile" | "desktop">("mobile");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const assetInputRef = useRef<HTMLInputElement>(null);
  const thumbInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ experiences: AdminExploreExperience[] }>("/api/admin/explore", "admin");
      setItems(res.experiences);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Explore experiences.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!previewExp) {
      setPreviewHtml(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewHtml(null);
    setPreviewError(null);
    api
      .getText(`/api/explore/sandbox/${previewExp.id}`, "admin")
      .then((html) => {
        if (!cancelled) setPreviewHtml(html);
      })
      .catch((err) => {
        if (!cancelled) setPreviewError(err instanceof Error ? err.message : "Could not load preview.");
      });
    return () => {
      cancelled = true;
    };
  }, [previewExp]);

  const activeItem = editing?.id ? items.find((x) => x.id === editing.id) ?? null : null;

  const openEditor = (exp?: AdminExploreExperience) => {
    setError(null);
    setNotice(null);
    setTab("details");
    if (!exp) {
      setEditing({ ...EMPTY_DRAFT });
    } else {
      setEditing({
        id: exp.id,
        title: exp.title,
        description: exp.description,
        status: exp.status,
        html: exp.html,
        css: exp.css,
        js: exp.js,
        mobileLayout: exp.mobileLayout,
        desktopLayout: exp.desktopLayout,
        animationConfig: exp.animationConfig,
      });
    }
  };

  const saveDraft = async (overrideStatus?: ExploreStatus) => {
    if (!editing) return;
    if (!editing.title.trim()) {
      setError("Please add a title before saving.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    const payload = {
      title: editing.title,
      description: editing.description,
      status: overrideStatus ?? editing.status,
      html: editing.html,
      css: editing.css,
      js: editing.js,
      mobileLayout: editing.mobileLayout,
      desktopLayout: editing.desktopLayout,
      animationConfig: editing.animationConfig,
    };

    try {
      if (editing.id) {
        const res = await api.put<{ experience: AdminExploreExperience }>(`/api/admin/explore/${editing.id}`, payload, "admin");
        setItems((prev) => prev.map((x) => (x.id === res.experience.id ? res.experience : x)));
        setEditing((f) => (f ? { ...f, status: res.experience.status } : f));
        setNotice(`Saved "${res.experience.title}" (${res.experience.status}).`);
      } else {
        const res = await api.post<{ experience: AdminExploreExperience }>("/api/admin/explore", payload, "admin");
        setItems((prev) => [...prev, res.experience]);
        setEditing((f) => (f ? { ...f, id: res.experience.id, status: res.experience.status } : f));
        setNotice(`Created "${res.experience.title}" (${res.experience.status}).`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save experience.");
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (exp: AdminExploreExperience, status: ExploreStatus) => {
    setError(null);
    try {
      const res = await api.put<{ experience: AdminExploreExperience }>(
        `/api/admin/explore/${exp.id}`,
        {
          title: exp.title,
          description: exp.description,
          status,
          html: exp.html,
          css: exp.css,
          js: exp.js,
          mobileLayout: exp.mobileLayout,
          desktopLayout: exp.desktopLayout,
          animationConfig: exp.animationConfig,
        },
        "admin",
      );
      setItems((prev) => prev.map((x) => (x.id === exp.id ? res.experience : x)));
      setNotice(`"${exp.title}" is now ${status}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update status.");
    }
  };

  const move = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setItems(copy);
    try {
      const res = await api.post<{ experiences: AdminExploreExperience[] }>(
        "/api/admin/explore/reorder",
        { orderedIds: copy.map((x) => x.id) },
        "admin",
      );
      setItems(res.experiences);
    } catch {
      void load();
    }
  };

  const remove = async (exp: AdminExploreExperience) => {
    try {
      await api.del(`/api/admin/explore/${exp.id}`, "admin");
      setItems((prev) => prev.filter((x) => x.id !== exp.id));
      if (editing?.id === exp.id) setEditing(null);
      setNotice(`Removed "${exp.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete experience.");
    }
  };

  const uploadAsset = async (kind: "thumbnail" | "asset", file: File) => {
    if (!editing?.id) {
      setError("Save the experience first before uploading assets.");
      return;
    }
    const form = new FormData();
    form.append("kind", kind);
    form.append("file", file);
    try {
      const res = await api.uploadWithProgress<{ experience: AdminExploreExperience; url: string }>(
        `/api/admin/explore/${editing.id}/assets`,
        form,
        () => {},
        "admin",
      ).promise;
      setItems((prev) => prev.map((x) => (x.id === res.experience.id ? res.experience : x)));
      setNotice(`Uploaded ${kind}. Copy its URL from the Assets tab.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Asset upload failed.");
    }
  };

  const removeAsset = async (assetId: string) => {
    if (!editing?.id) return;
    try {
      const res = await api.del<{ experience: AdminExploreExperience }>(
        `/api/admin/explore/${editing.id}/assets/${assetId}`,
        "admin",
      );
      setItems((prev) => prev.map((x) => (x.id === res.experience.id ? res.experience : x)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove asset.");
    }
  };

  const copyAssetUrl = async (assetId: string) => {
    const url = `/api/explore/assets/${assetId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(assetId);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-[0.58rem] text-gold">Isolated Interactive Canvas</p>
          <h2 className="serif mt-1 text-3xl font-light sm:text-4xl">Explore Manager</h2>
          <p className="mt-2 max-w-2xl text-sm text-ivory/55">
            Add handcrafted HTML, CSS, and JavaScript experiences. Original design, colors, typography, and animations are preserved verbatim inside a strictly sandboxed iframe — isolated from admin credentials, cookies, and APIs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openEditor()}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 bg-ivory px-5 text-xs tracking-[0.2em] uppercase text-ink transition hover:bg-gold-soft"
        >
          <Plus className="h-4 w-4" /> New experience
        </button>
      </div>

      {error && (
        <div role="alert" className="border border-ember/50 bg-ember/10 p-3.5 text-sm text-[#f3b0a6]">
          {error}
        </div>
      )}
      {notice && <div className="border border-gold/40 bg-gold/10 p-3.5 text-sm text-gold-soft">{notice}</div>}

      {/* List */}
      {loading ? (
        <p className="py-10 text-center text-sm text-ivory/50">Loading experiences…</p>
      ) : items.length === 0 && !editing ? (
        <div className="border border-dashed border-ivory/20 bg-night/60 px-6 py-12 text-center">
          <p className="serif text-2xl font-light text-ivory/80">No Explore experiences yet.</p>
          <p className="mt-2 text-sm text-ivory/45">
            Create your first handcrafted experience here when it is ready. Nothing generic is generated automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((exp, idx) => (
            <div
              key={exp.id}
              className="flex flex-col gap-4 border border-ivory/10 bg-night p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-center gap-4">
                {exp.thumbnailAssetId ? (
                  <img
                    src={`/api/explore/assets/${exp.thumbnailAssetId}`}
                    alt=""
                    className="h-14 w-20 shrink-0 object-cover border border-ivory/10"
                  />
                ) : (
                  <div className="flex h-14 w-20 shrink-0 items-center justify-center border border-ivory/10 bg-char text-[10px] uppercase text-ivory/35">
                    #{idx + 1}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="serif truncate text-2xl font-light">{exp.title}</h3>
                    <span
                      className={`px-2 py-0.5 text-[10px] uppercase tracking-[0.16em] ${
                        exp.status === "published"
                          ? "bg-[#31472a] text-[#b4d9a3]"
                          : exp.status === "hidden"
                            ? "bg-ivory/10 text-ivory/50"
                            : "bg-gold/20 text-gold-soft"
                      }`}
                    >
                      {exp.status}
                    </span>
                  </div>
                  <p className="truncate text-xs text-ivory/45">{exp.description || "No description"}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void move(idx, -1)}
                  disabled={idx === 0}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center border border-ivory/15 text-ivory/65 hover:text-ivory disabled:opacity-25"
                  aria-label="Move up"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void move(idx, 1)}
                  disabled={idx === items.length - 1}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center border border-ivory/15 text-ivory/65 hover:text-ivory disabled:opacity-25"
                  aria-label="Move down"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewExp(exp)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 border border-ivory/20 px-3 text-xs text-ivory/80 hover:border-ivory/50"
                >
                  <Eye className="h-3.5 w-3.5" /> Preview
                </button>
                <button
                  type="button"
                  onClick={() => openEditor(exp)}
                  className="min-h-[40px] border border-gold/45 px-3 text-xs text-gold-soft hover:bg-gold/10"
                >
                  Edit
                </button>
                {exp.status === "published" ? (
                  <button
                    type="button"
                    onClick={() => void toggleStatus(exp, "hidden")}
                    className="inline-flex min-h-[40px] items-center gap-1 border border-ivory/15 px-3 text-xs text-ivory/60 hover:text-ivory"
                  >
                    <EyeOff className="h-3.5 w-3.5" /> Hide
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void toggleStatus(exp, "published")}
                    className="min-h-[40px] border border-[#7ea66d] px-3 text-xs text-[#b4d9a3] hover:bg-[#31472a]"
                  >
                    Publish
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void remove(exp)}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center border border-ivory/15 text-ivory/45 hover:border-ember hover:text-[#f0a599]"
                  aria-label={`Delete ${exp.title}`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Editor drawer / panel */}
      {editing && (
        <section className="border border-gold/35 bg-night p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ivory/10 pb-4">
            <h3 className="serif text-2xl font-light">{editing.id ? "Edit Experience" : "New Explore Experience"}</h3>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="inline-flex min-h-[38px] items-center gap-1 text-xs uppercase tracking-[0.18em] text-ivory/50 hover:text-ivory"
            >
              <X className="h-4 w-4" /> Close editor
            </button>
          </div>

          <div className="mt-4 flex gap-2 overflow-x-auto pb-2 no-scrollbar">
            {(["details", "html", "css", "js", "assets"] as CodeTab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`min-h-[40px] shrink-0 border px-4 text-xs uppercase tracking-[0.18em] ${
                  tab === t ? "border-gold-soft bg-gold/15 text-gold-soft" : "border-ivory/15 text-ivory/55 hover:text-ivory"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="mt-4">
            {tab === "details" && (
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs text-ivory/65">Title</span>
                  <input
                    value={editing.title}
                    onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                    placeholder="Experience title"
                    className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-ivory/65">Status</span>
                  <select
                    value={editing.status}
                    onChange={(e) => setEditing({ ...editing, status: e.target.value as ExploreStatus })}
                    className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                  >
                    <option value="draft">Draft</option>
                    <option value="published">Published</option>
                    <option value="hidden">Hidden (unpublished)</option>
                  </select>
                </label>
                <label className="block md:col-span-2">
                  <span className="mb-1 block text-xs text-ivory/65">Description</span>
                  <textarea
                    rows={2}
                    value={editing.description}
                    onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                    className="w-full border border-ivory/15 bg-char p-3 text-sm text-ivory outline-none focus:border-gold"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-ivory/65">Mobile layout notes</span>
                  <input
                    value={editing.mobileLayout}
                    onChange={(e) => setEditing({ ...editing, mobileLayout: e.target.value })}
                    className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-ivory/65">Desktop layout notes</span>
                  <input
                    value={editing.desktopLayout}
                    onChange={(e) => setEditing({ ...editing, desktopLayout: e.target.value })}
                    className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                  />
                </label>
              </div>
            )}

            {tab === "html" && (
              <div>
                <p className="mb-2 text-xs text-ivory/50">
                  Paste either a fragment or a complete HTML document. Original structure, inline styles, and SVG/canvas are preserved.
                </p>
                <textarea
                  rows={14}
                  spellCheck={false}
                  value={editing.html}
                  onChange={(e) => setEditing({ ...editing, html: e.target.value })}
                  placeholder="<div class='scene'>...</div>"
                  className="w-full border border-ivory/15 bg-[#09080c] p-3 font-mono text-xs leading-relaxed text-ivory outline-none focus:border-gold"
                />
              </div>
            )}

            {tab === "css" && (
              <textarea
                rows={14}
                spellCheck={false}
                value={editing.css}
                onChange={(e) => setEditing({ ...editing, css: e.target.value })}
                placeholder="/* Original CSS preserved verbatim */"
                className="w-full border border-ivory/15 bg-[#09080c] p-3 font-mono text-xs leading-relaxed text-ivory outline-none focus:border-gold"
              />
            )}

            {tab === "js" && (
              <div>
                <p className="mb-2 text-xs text-ivory/50">
                  Runs inside an isolated sandboxed iframe (no cookies, no parent DOM, no API access).
                </p>
                <textarea
                  rows={14}
                  spellCheck={false}
                  value={editing.js}
                  onChange={(e) => setEditing({ ...editing, js: e.target.value })}
                  placeholder="// Original interactive JavaScript preserved verbatim"
                  className="w-full border border-ivory/15 bg-[#09080c] p-3 font-mono text-xs leading-relaxed text-ivory outline-none focus:border-gold"
                />
              </div>
            )}

            {tab === "assets" && (
              <div className="space-y-4">
                {!editing.id ? (
                  <p className="text-sm text-ivory/55">Save the experience first to upload a thumbnail or supporting assets.</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-3">
                      <input
                        ref={thumbInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void uploadAsset("thumbnail", f);
                          e.target.value = "";
                        }}
                      />
                      <input
                        ref={assetInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif,audio/mpeg,audio/wav,audio/ogg,video/mp4,video/webm,font/woff2,font/woff"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void uploadAsset("asset", f);
                          e.target.value = "";
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => thumbInputRef.current?.click()}
                        className="inline-flex min-h-[44px] items-center gap-2 border border-gold/50 px-4 text-xs uppercase tracking-[0.16em] text-ivory hover:bg-gold/10"
                      >
                        <Upload className="h-3.5 w-3.5" /> Upload thumbnail
                      </button>
                      <button
                        type="button"
                        onClick={() => assetInputRef.current?.click()}
                        className="inline-flex min-h-[44px] items-center gap-2 border border-ivory/20 px-4 text-xs uppercase tracking-[0.16em] text-ivory/80 hover:border-ivory/50"
                      >
                        <Upload className="h-3.5 w-3.5" /> Upload asset
                      </button>
                    </div>

                    {activeItem?.assets.length ? (
                      <ul className="space-y-2">
                        {activeItem.assets.map((a) => (
                          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 border border-ivory/10 bg-char p-3 text-xs">
                            <div className="min-w-0">
                              <p className="truncate text-ivory/90">
                                {a.originalName}{" "}
                                {a.kind === "thumbnail" && <span className="ml-2 text-[10px] uppercase text-gold-soft">Thumbnail</span>}
                              </p>
                              <p className="font-mono text-[10px] text-ivory/45">
                                /api/explore/assets/{a.id} · {formatBytes(a.sizeBytes)}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void copyAssetUrl(a.id)}
                                className="inline-flex min-h-[36px] items-center gap-1 border border-ivory/20 px-2.5 text-[10px] uppercase text-ivory/75"
                              >
                                {copiedId === a.id ? <Check className="h-3 w-3 text-[#b4d9a3]" /> : <Copy className="h-3 w-3" />}
                                {copiedId === a.id ? "Copied" : "Copy URL"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeAsset(a.id)}
                                className="flex min-h-[36px] min-w-[36px] items-center justify-center border border-ivory/15 text-ivory/45 hover:border-ember hover:text-[#f0a599]"
                                aria-label="Remove asset"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-ivory/40">No assets uploaded yet.</p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-ivory/10 pt-4">
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveDraft()}
              className="inline-flex min-h-[44px] items-center gap-2 bg-ivory px-5 text-xs tracking-[0.2em] uppercase text-ink hover:bg-gold-soft disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" /> {saving ? "Saving…" : "Save draft"}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveDraft("published")}
              className="inline-flex min-h-[44px] items-center gap-2 border border-[#7ea66d] px-5 text-xs tracking-[0.2em] uppercase text-[#b4d9a3] hover:bg-[#31472a] disabled:opacity-50"
            >
              Save &amp; Publish
            </button>
            {activeItem && (
              <button
                type="button"
                onClick={() => setPreviewExp(activeItem)}
                className="inline-flex min-h-[44px] items-center gap-2 border border-ivory/25 px-5 text-xs tracking-[0.2em] uppercase text-ivory/80 hover:border-ivory"
              >
                <Eye className="h-3.5 w-3.5" /> Preview sandbox
              </button>
            )}
          </div>
        </section>
      )}

      {/* Sandboxed Preview Modal */}
      {previewExp && (
        <div className="fixed inset-0 z-[90] flex flex-col bg-black/95 p-3 sm:p-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <p className="eyebrow mr-3 text-[0.6rem] text-gold">Sandbox Preview · {previewExp.title}</p>
              <button
                type="button"
                onClick={() => setPreviewMode("mobile")}
                className={`inline-flex min-h-[38px] items-center gap-1.5 border px-3 text-[11px] uppercase ${
                  previewMode === "mobile" ? "border-gold-soft text-gold-soft" : "border-ivory/20 text-ivory/55"
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" /> Mobile
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode("desktop")}
                className={`inline-flex min-h-[38px] items-center gap-1.5 border px-3 text-[11px] uppercase ${
                  previewMode === "desktop" ? "border-gold-soft text-gold-soft" : "border-ivory/20 text-ivory/55"
                }`}
              >
                <Monitor className="h-3.5 w-3.5" /> Desktop
              </button>
            </div>
            <button
              type="button"
              onClick={() => setPreviewExp(null)}
              className="inline-flex min-h-[40px] items-center gap-1.5 border border-ivory/25 px-4 text-xs uppercase tracking-[0.18em] text-ivory hover:border-ivory"
            >
              <X className="h-4 w-4" /> Close
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
            {previewError ? (
              <p className="serif text-lg italic text-rose-200/80">{previewError}</p>
            ) : !previewHtml ? (
              <p className="serif text-lg italic text-ivory/50">Loading preview…</p>
            ) : (
              <iframe
                key={`${previewExp.id}-${previewExp.updatedAt}`}
                title={`Preview: ${previewExp.title}`}
                srcDoc={previewHtml}
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
                className={`border border-ivory/20 bg-black transition-all ${
                  previewMode === "mobile" ? "h-full max-h-[760px] w-full max-w-[390px]" : "h-full w-full"
                }`}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
