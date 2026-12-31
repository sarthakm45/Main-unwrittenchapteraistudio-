import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { audio } from "../audio/engine";
import { api, ApiError } from "../lib/api";
import { useApp } from "../state/AppContext";
import { BackButton, Motes, SoundToggle } from "../components/ui";
import type { ExplorePublicExperience, ExplorePublicPayload } from "../types/app";

const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];

export function Explore() {
  const { go, markExploreUnlocked, markSessionCompleted } = useApp();
  const [data, setData] = useState<ExplorePublicPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<ExplorePublicExperience | null>(null);
  const [sandboxHtml, setSandboxHtml] = useState<string | null>(null);
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [sandboxAttempt, setSandboxAttempt] = useState(0);
  const [hover, setHover] = useState<number | null>(null);

  const loadExplore = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<ExplorePublicPayload>("/api/explore", "visitor");
      setData(res);
      markExploreUnlocked(res.unlocked);
      // When there is a single published experience, open it directly so clicking Explore shows it immediately
      if (res.unlocked && res.experiences.length === 1) {
        setActive(res.experiences[0]);
      }
    } catch (err) {
      if (err instanceof ApiError && err.state === "completed") {
        markSessionCompleted();
        return;
      }
      setError(err instanceof Error ? err.message : "Could not load Explore Mode.");
    } finally {
      setLoading(false);
    }
  }, [markExploreUnlocked, markSessionCompleted]);

  useEffect(() => {
    void loadExplore();
  }, [loadExplore]);

  // Fetch isolated sandbox HTML with Bearer + cookie auth and render via srcDoc
  // (avoids Android Chrome third-party cookie drops and frame-ancestors blocks inside embedded previews)
  useEffect(() => {
    if (!active) {
      setSandboxHtml(null);
      setSandboxError(null);
      setSandboxLoading(false);
      return;
    }
    let cancelled = false;
    setSandboxLoading(true);
    setSandboxError(null);
    setSandboxHtml(null);
    api
      .getText(active.sandboxUrl, "visitor")
      .then((html) => {
        if (!cancelled) setSandboxHtml(html);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          go("invite");
          return;
        }
        setSandboxError(err instanceof Error ? err.message : "Could not open this experience.");
      })
      .finally(() => {
        if (!cancelled) setSandboxLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, sandboxAttempt, go]);

  const closeActive = useCallback(() => {
    if (data && data.experiences.length === 1) {
      go("hub");
      return;
    }
    setActive(null);
  }, [data, go]);

  // Close active sandbox with Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && active) closeActive();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, closeActive]);

  if (loading) {
    return (
      <div className="relative flex h-full w-full flex-col items-center justify-center bg-[#0a1012]">
        <Motes count={12} color="rgba(185,154,91,0.6)" />
        <p className="eyebrow text-gold/80">Explore</p>
        <p className="serif mt-3 text-xl italic text-ivory/50">Opening Explore…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="relative flex h-full w-full flex-col items-center justify-center bg-[#0a1012] px-6 text-center">
        <p className="eyebrow text-gold">Explore</p>
        <p className="serif mt-4 max-w-md text-xl italic text-ivory/75">{error}</p>
        <div className="mt-8 flex items-center gap-6">
          <button onClick={() => void loadExplore()} className="eyebrow min-h-[44px] border-b border-gold/60 pb-2 text-ivory">
            Try again
          </button>
          <BackButton onClick={() => go("hub")} label="Doors" />
        </div>
      </div>
    );
  }

  // Fallback if the backend declines Explore access for this session
  if (!data?.unlocked) {
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#0a1012]">
        <Motes count={14} color="rgba(185,154,91,0.6)" />
        <header className="relative z-10 flex items-center justify-between px-5 py-5 sm:px-10 sm:py-7">
          <BackButton onClick={() => go("hub")} label="Doors" />
          <SoundToggle />
        </header>
        <div className="relative z-10 m-auto max-w-xl px-6 text-center">
          <p className="eyebrow text-gold">II · Explore</p>
          <h1 className="serif mt-4 text-[clamp(2.4rem,5.5vw,4.5rem)] font-light leading-[0.95]">
            This door is <em className="text-gold-soft">closed.</em>
          </h1>
          <p className="serif mt-5 text-xl italic text-ivory/60">
            An active viewing session is required to open Explore Mode.
          </p>
          <button
            onClick={() => go("hub")}
            className="eyebrow mt-10 min-h-[44px] border-b border-gold/60 pb-2 text-ivory transition hover:tracking-[0.5em]"
          >
            Return to the Doors
          </button>
        </div>
      </div>
    );
  }

  // Unlocked, no experiences published yet by Admin
  if (data.experiences.length === 0) {
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#0a1012]">
        <Motes count={18} color="rgba(217,194,140,0.65)" />
        <header className="relative z-10 flex items-center justify-between px-5 py-5 sm:px-10 sm:py-7">
          <BackButton onClick={() => go("hub")} label="Doors" />
          <SoundToggle />
        </header>
        <div className="relative z-10 m-auto max-w-xl px-6 text-center">
          <p className="eyebrow text-gold">II · Explore · Unlocked</p>
          <h1 className="serif mt-5 text-[clamp(2.2rem,5vw,4rem)] font-light leading-tight">
            The room is <em className="text-gold-soft">ready.</em>
          </h1>
          <p className="serif mt-4 text-lg italic text-ivory/55">
            Handcrafted interactive experiences published in Admin Studio will appear here, preserving their original design and animations.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-ink">
      {/* Desktop expanding panels / Mobile clean vertical stack */}
      <div className="scroll-thin absolute inset-0 overflow-y-auto md:overflow-hidden">
        <div className="flex min-h-full flex-col pt-20 md:h-full md:flex-row md:pt-0">
          {data.experiences.map((exp, i) => {
            const grow = hover === null ? 1 : hover === i ? 2.2 : 0.78;
            return (
              <motion.button
                key={exp.id}
                onMouseEnter={() => {
                  setHover(i);
                  audio.chime(i * 2);
                }}
                onMouseLeave={() => setHover(null)}
                onClick={() => {
                  audio.whoosh();
                  setActive(exp);
                }}
                className="group relative flex min-h-[220px] min-w-0 flex-col justify-between overflow-hidden border-t border-ivory/10 text-left md:min-h-0 md:border-l md:border-t-0 first:md:border-l-0"
                style={{
                  flexGrow: grow,
                  flexBasis: 0,
                  transition: "flex-grow 0.9s cubic-bezier(.2,.7,.2,1)",
                }}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.1 + i * 0.12, duration: 0.8 }}
              >
                {exp.thumbnailUrl ? (
                  <img
                    src={exp.thumbnailUrl}
                    alt=""
                    loading="lazy"
                    className={`absolute inset-0 h-full w-full object-cover transition-all duration-1000 ${
                      hover === i ? "scale-105 brightness-105" : "brightness-60"
                    }`}
                  />
                ) : (
                  <div
                    className="absolute inset-0"
                    style={{
                      background:
                        "radial-gradient(ellipse 65% 65% at 50% 42%, rgba(185,154,91,0.28), rgba(16,14,20,0.92) 72%), #0b0a0e",
                    }}
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/45" />
                <div className="relative flex h-full flex-col justify-between p-6 pt-8 sm:p-8 md:pt-24">
                  <span className="serif text-3xl italic text-gold/80">{ROMAN[i] ?? String(i + 1)}</span>
                  <div>
                    <h2 className="serif text-[clamp(1.7rem,3.4vw,3.1rem)] font-light leading-[1.02]">{exp.title}</h2>
                    {exp.description && (
                      <p
                        className={`serif mt-3 max-w-xs text-base italic text-ivory/70 transition-all duration-700 md:max-h-0 md:overflow-hidden md:opacity-0 ${
                          hover === i ? "md:max-h-28 md:opacity-100" : ""
                        }`}
                      >
                        {exp.description}
                      </p>
                    )}
                    <p className="eyebrow mt-4 text-[0.55rem] text-gold-soft/85">Tap to enter</p>
                  </div>
                </div>
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* Top chrome */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between bg-gradient-to-b from-black/80 to-transparent p-5 sm:p-8">
        <div className="pointer-events-auto">
          <BackButton onClick={() => go("hub")} label="Doors" />
        </div>
        <div className="pointer-events-auto">
          <SoundToggle />
        </div>
      </div>

      {/* Isolated sandboxed iframe viewer — preserves original HTML/CSS/JS/animations verbatim
          while strictly isolating cookies, tokens, storage, and privileged APIs. */}
      <AnimatePresence>
        {active && (
          <motion.div
            key={active.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45 }}
            className="fixed inset-0 z-[75] flex flex-col bg-black"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-ivory/10 bg-[#08070a]/95 px-4 py-3 sm:px-6">
              <div className="min-w-0 pr-4">
                <p className="eyebrow truncate text-[0.58rem] text-gold">{active.title}</p>
              </div>
              <button
                onClick={closeActive}
                className="eyebrow flex min-h-[40px] shrink-0 items-center gap-2 text-[0.58rem] text-ivory/75 transition hover:text-ivory"
                aria-label="Close experience"
              >
                <span>{data.experiences.length === 1 ? "Doors" : "Close"}</span>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
              {sandboxLoading && (
                <div className="flex flex-col items-center justify-center px-6 text-center">
                  <p className="eyebrow text-[0.56rem] text-gold/80">Preparing</p>
                  <p className="serif mt-3 text-xl italic text-ivory/60">Unfolding {active.title}…</p>
                </div>
              )}
              {!sandboxLoading && sandboxError && (
                <div className="flex max-w-md flex-col items-center justify-center px-6 text-center">
                  <p className="eyebrow text-[0.56rem] text-gold">Explore</p>
                  <p className="serif mt-4 text-xl italic text-ivory/75">{sandboxError}</p>
                  <button
                    onClick={() => setSandboxAttempt((n) => n + 1)}
                    className="eyebrow mt-8 min-h-[44px] border-b border-gold/60 pb-2 text-ivory"
                  >
                    Try again
                  </button>
                </div>
              )}
              {!sandboxLoading && !sandboxError && sandboxHtml && (
                <iframe
                  title={active.title}
                  srcDoc={sandboxHtml}
                  sandbox="allow-scripts"
                  referrerPolicy="no-referrer"
                  className="h-full w-full flex-1 border-0 bg-black"
                />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
