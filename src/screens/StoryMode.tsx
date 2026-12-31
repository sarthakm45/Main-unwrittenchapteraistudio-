import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Volume2, VolumeX, Play, Pause, Maximize2, List } from "lucide-react";
import { audio } from "../audio/engine";
import { api, ApiError, formatSeconds } from "../lib/api";
import { useApp } from "../state/AppContext";
import { BackButton, Motes } from "../components/ui";
import { CinematicDestruction } from "../components/CinematicDestruction";
import type { DecisionChoice, StoryPublicConfig, VisitorSessionState } from "../types/app";

type PlayStage = "loading" | "unavailable" | "main" | "ending" | "destruction";

export function StoryMode() {
  const { go, markExploreUnlocked, markSessionCompleted, settings, setSettings } = useApp();
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastProgressSentRef = useRef(0);
  const decisionLockRef = useRef(false);

  const [stage, setStage] = useState<PlayStage>("loading");
  const [config, setConfig] = useState<StoryPublicConfig | null>(null);
  const [sessionInfo, setSessionInfo] = useState<VisitorSessionState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showChapters, setShowChapters] = useState(false);
  const [showDecision, setShowDecision] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [chosenEnding, setChosenEnding] = useState<DecisionChoice | null>(null);
  const [unlockToast, setUnlockToast] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    setErrorMsg(null);
    try {
      const res = await api.get<{ story: StoryPublicConfig; progress: VisitorSessionState }>("/api/story/config", "visitor");
      setConfig(res.story);
      setSessionInfo(res.progress);
      if (res.progress.decision) {
        setChosenEnding(res.progress.decision);
        const endingSlot = res.progress.decision === "YES" ? "yes_ending" : "no_ending";
        if (res.story.slots[endingSlot].available) {
          setStage("ending");
        } else {
          setStage("destruction");
        }
        return;
      }
      if (!res.story.slots.main.available) {
        setStage("unavailable");
        return;
      }
      setStage("main");
    } catch (err) {
      if (err instanceof ApiError && err.state === "completed") {
        markSessionCompleted();
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : "Could not load Story Mode.");
      setStage("unavailable");
    }
  }, [markSessionCompleted]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  // Compute when the YES/NO overlay appears over Video 1
  const decisionTriggerSec = useMemo(() => {
    if (!config) return null;
    if (config.decisionMode === "custom" && config.decisionTimestampSeconds !== null) {
      return config.decisionTimestampSeconds;
    }
    const effectiveDur = duration || config.slots.main.durationSeconds || 0;
    if (!effectiveDur) return null;
    return Math.max(0, effectiveDur - (config.decisionTailSeconds || 12));
  }, [config, duration]);

  const activeChapter = useMemo(() => {
    if (!config?.chapters.length) return null;
    let cur = config.chapters[0];
    for (const ch of config.chapters) {
      if (currentTime >= ch.timestampSeconds) cur = ch;
    }
    return cur;
  }, [config, currentTime]);

  const reportProgress = useCallback(
    async (sec: number, dur: number, force = false) => {
      if (stage !== "main") return;
      if (!force && Math.abs(sec - lastProgressSentRef.current) < 4) return;
      lastProgressSentRef.current = sec;
      try {
        const res = await api.post<{
          completedChapters: number[];
          exploreUnlocked: boolean;
          unlockedNow: boolean;
        }>("/api/story/progress", { currentSeconds: sec, durationSeconds: dur || undefined }, "visitor");
        setSessionInfo((prev) => (prev ? { ...prev, completedChapters: res.completedChapters, exploreUnlocked: res.exploreUnlocked } : prev));
        markExploreUnlocked(res.exploreUnlocked, res.completedChapters);
        if (res.unlockedNow) {
          audio.chime(4);
          setUnlockToast(true);
          window.setTimeout(() => setUnlockToast(false), 5000);
        }
      } catch (err) {
        if (err instanceof ApiError && err.state === "completed") {
          markSessionCompleted();
        }
      }
    },
    [stage, markExploreUnlocked, markSessionCompleted],
  );

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const t = v.currentTime;
    setCurrentTime(t);
    if (Number.isFinite(v.duration) && v.duration > 0 && v.duration !== duration) {
      setDuration(v.duration);
    }
    if (stage === "main") {
      if (decisionTriggerSec !== null && t >= decisionTriggerSec && !chosenEnding) {
        setShowDecision(true);
      }
      void reportProgress(t, v.duration);
    }
  };

  const handleEnded = () => {
    setPlaying(false);
    if (stage === "main" && !chosenEnding) {
      // Hold final frame with the cinematic YES/NO overlay
      setShowDecision(true);
      void reportProgress(duration || currentTime, duration, true);
    } else if (stage === "ending") {
      // After either ending video finishes -> common destruction sequence
      setStage("destruction");
    }
  };

  const togglePlay = async () => {
    const v = videoRef.current;
    if (!v) return;
    audio.init();
    if (v.paused) {
      try {
        await v.play();
        setPlaying(true);
        setVideoError(null);
      } catch {
        setVideoError("Playback could not start. Tap play again to continue.");
      }
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  };

  const chooseDecision = async (choice: DecisionChoice) => {
    if (decisionLockRef.current || decisionBusy || chosenEnding) return;
    decisionLockRef.current = true;
    setDecisionBusy(true);
    setDecisionError(null);
    audio.init();
    audio.chime(choice === "YES" ? 4 : 1);

    try {
      const res = await api.post<{ decision: DecisionChoice; endingSlot: "yes_ending" | "no_ending" }>(
        "/api/story/decision",
        { choice },
        "visitor",
      );
      setChosenEnding(res.decision);
      setShowDecision(false);
      setVideoError(null);
      setCurrentTime(0);
      setDuration(0);

      // Pause main video before unloading source so memory stays clean
      if (videoRef.current) {
        videoRef.current.pause();
      }

      if (config?.slots[res.endingSlot].available) {
        setStage("ending");
      } else {
        // Fallback directly into destruction if admin hasn't uploaded the ending video yet
        setStage("destruction");
      }
    } catch (err) {
      decisionLockRef.current = false;
      setDecisionBusy(false);
      if (err instanceof ApiError && err.state === "completed") {
        markSessionCompleted();
        return;
      }
      setDecisionError(err instanceof Error ? err.message : "Could not record your choice. Please try again.");
    }
  };

  // Auto-start ending video once mounted
  useEffect(() => {
    if (stage !== "ending") return;
    const v = videoRef.current;
    if (!v) return;
    v.load();
    void v.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  }, [stage, chosenEnding]);

  // Keyboard accessibility (Space toggles play/pause, F toggles fullscreen, Escape closes drawer)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (stage === "destruction") return;
      if (e.key === " ") {
        e.preventDefault();
        void togglePlay();
      } else if (e.key === "f" || e.key === "F") {
        toggleFullscreen();
      } else if (e.key === "Escape" && showChapters) {
        setShowChapters(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const confirmSessionComplete = useCallback(async () => {
    try {
      await api.post("/api/session/complete", {}, "visitor");
    } catch {
      // markSessionCompleted still runs to close UI; backend status check enforces closure on revisit
    }
  }, []);

  if (stage === "destruction") {
    return (
      <CinematicDestruction
        onConfirmComplete={confirmSessionComplete}
        onFinished={markSessionCompleted}
      />
    );
  }

  const videoSrc =
    stage === "main"
      ? "/api/story/video/main"
      : stage === "ending" && chosenEnding
        ? `/api/story/video/${chosenEnding === "YES" ? "yes_ending" : "no_ending"}`
        : null;

  return (
    <div ref={containerRef} className="relative flex h-full w-full flex-col overflow-hidden bg-black">
      {/* Top bar */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between bg-gradient-to-b from-black/85 via-black/40 to-transparent px-4 py-4 sm:px-8 sm:py-6">
        <div className="pointer-events-auto flex items-center gap-4">
          {stage !== "ending" && <BackButton onClick={() => go("hub")} label="Doors" />}
          {activeChapter && stage === "main" && (
            <span className="eyebrow hidden text-[0.58rem] text-ivory/65 md:inline">
              <span className="text-gold">{String(activeChapter.number).padStart(2, "0")}</span>
              <span className="mx-2 text-ivory/25">·</span>
              {activeChapter.title}
            </span>
          )}
          {stage === "ending" && (
            <span className="eyebrow text-[0.58rem] text-gold-soft">
              {chosenEnding === "YES" ? "Ending · Yes" : "Ending · No"}
            </span>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-3 sm:gap-5">
          {stage === "main" && config && (
            <button
              onClick={() => setShowChapters((s) => !s)}
              className="eyebrow flex min-h-[40px] items-center gap-2 text-[0.58rem] text-ivory/65 transition hover:text-ivory"
              aria-expanded={showChapters}
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Moments</span>
            </button>
          )}
          <button
            onClick={() => setSettings({ muted: !settings.muted })}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center text-ivory/65 transition hover:text-ivory"
            aria-label={settings.muted ? "Unmute video" : "Mute video"}
          >
            {settings.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button
            onClick={toggleFullscreen}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center text-ivory/65 transition hover:text-ivory"
            aria-label="Toggle fullscreen"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main content */}
      {stage === "loading" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <Motes count={16} />
          <p className="eyebrow text-gold/80">Preparing the film</p>
          <p className="serif text-xl italic text-ivory/50">One quiet moment…</p>
        </div>
      )}

      {stage === "unavailable" && (
        <div className="relative flex flex-1 flex-col items-center justify-center px-6 text-center">
          <Motes count={18} />
          <p className="eyebrow text-gold">Story Mode</p>
          <h1 className="serif mt-5 max-w-xl text-[clamp(2rem,5vw,3.6rem)] font-light leading-tight text-balance">
            {errorMsg ? "The film could not be opened." : "The story film is waiting to be uploaded."}
          </h1>
          <p className="serif mt-4 max-w-md text-lg italic text-ivory/55">
            {errorMsg ?? "Once the administrator publishes the main story video in Admin Studio, it will play here as one continuous film."}
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-6">
            <button
              onClick={() => void loadConfig()}
              className="eyebrow min-h-[44px] border border-gold/50 px-6 py-3 text-ivory transition hover:border-gold-soft"
            >
              Try again
            </button>
            <button
              onClick={() => go("hub")}
              className="eyebrow min-h-[44px] px-4 py-3 text-ivory/55 transition hover:text-ivory"
            >
              Return to the doors
            </button>
          </div>
        </div>
      )}

      {(stage === "main" || stage === "ending") && videoSrc && (
        <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black">
          <video
            key={videoSrc}
            ref={videoRef}
            src={videoSrc}
            playsInline
            preload="metadata"
            muted={settings.muted}
            onClick={() => {
              if (!showDecision) void togglePlay();
            }}
            onTimeUpdate={handleTimeUpdate}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDuration(d);
              // Resume gently from previous position in Video 1
              if (stage === "main" && sessionInfo?.currentWatchSeconds && sessionInfo.currentWatchSeconds > 2) {
                const resumeTo = Math.min(sessionInfo.currentWatchSeconds, Math.max(0, d - 1));
                e.currentTarget.currentTime = resumeTo;
              }
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => setBuffering(false)}
            onEnded={handleEnded}
            onError={() => setVideoError("This video could not be played. Check your connection or contact the administrator.")}
            className="h-full w-full object-contain"
          />

          {/* Center play button when paused and decision isn't open */}
          <AnimatePresence>
            {!playing && !showDecision && !videoError && (
              <motion.button
                key="play-overlay"
                onClick={() => void togglePlay()}
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.45 }}
                className="group absolute flex flex-col items-center gap-4 focus:outline-none"
                aria-label="Play film"
              >
                <span className="flex h-20 w-20 items-center justify-center rounded-full border border-gold/60 bg-black/55 backdrop-blur-sm transition duration-500 group-hover:scale-105 group-hover:border-gold-soft sm:h-24 sm:w-24">
                  <Play className="ml-1 h-7 w-7 text-ivory sm:h-8 sm:w-8" strokeWidth={1.3} />
                </span>
                <span className="eyebrow text-[0.6rem] text-ivory/80">
                  {currentTime > 1 ? "Resume film" : stage === "ending" ? "Play ending" : "Begin the film"}
                </span>
              </motion.button>
            )}
          </AnimatePresence>

          {/* Subtle buffering cue */}
          {buffering && (
            <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center">
              <p className="eyebrow text-[0.58rem] text-gold-soft/80">Buffering…</p>
            </div>
          )}

          {/* Friendly playback error */}
          {videoError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 px-6 text-center">
              <p className="serif max-w-md text-xl italic text-ivory/80">{videoError}</p>
              <button
                onClick={() => {
                  setVideoError(null);
                  videoRef.current?.load();
                  void togglePlay();
                }}
                className="eyebrow mt-6 min-h-[44px] border-b border-gold/60 pb-2 text-ivory"
              >
                Retry playback
              </button>
            </div>
          )}

          {/* Explore unlocked subtle toast */}
          <AnimatePresence>
            {unlockToast && (
              <motion.div
                initial={{ opacity: 0, y: -16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                className="pointer-events-none absolute top-20 z-30 border border-gold/40 bg-black/75 px-5 py-3 text-center backdrop-blur-sm"
              >
                <p className="eyebrow text-[0.58rem] text-gold-soft">Explore Mode Unlocked</p>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Interactive Cinematic YES / NO Decision Overlay */}
          <AnimatePresence>
            {stage === "main" && showDecision && !chosenEnding && (
              <motion.div
                key="decision-overlay"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 1.4, ease: "easeInOut" }}
                className="absolute inset-0 z-40 flex flex-col items-center justify-end bg-gradient-to-t from-black/92 via-black/45 to-transparent px-6 pb-16 text-center sm:justify-center sm:bg-black/55 sm:pb-0 sm:backdrop-blur-[2px]"
                role="dialog"
                aria-modal="true"
                aria-label="The final decision"
              >
                <motion.p
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.4, duration: 1 }}
                  className="eyebrow text-gold-soft"
                >
                  The Final Question
                </motion.p>
                <motion.div
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.85, duration: 1.2 }}
                  className="mt-10 flex w-full max-w-md flex-col items-center gap-4 sm:mt-14 sm:max-w-xl sm:flex-row sm:justify-center sm:gap-14"
                >
                  <button
                    type="button"
                    disabled={decisionBusy}
                    onClick={() => void chooseDecision("YES")}
                    className="group relative flex min-h-[60px] w-full max-w-[240px] items-center justify-center border border-gold-soft/75 bg-black/50 px-10 py-4 transition-all duration-700 hover:bg-gold-soft hover:text-ink disabled:cursor-wait disabled:opacity-50"
                  >
                    <span className="serif text-3xl font-light tracking-[0.22em] sm:text-4xl">YES</span>
                  </button>
                  <button
                    type="button"
                    disabled={decisionBusy}
                    onClick={() => void chooseDecision("NO")}
                    className="group relative flex min-h-[60px] w-full max-w-[240px] items-center justify-center border border-ivory/35 bg-black/50 px-10 py-4 text-ivory/90 transition-all duration-700 hover:border-ivory hover:bg-ivory/10 disabled:cursor-wait disabled:opacity-50"
                  >
                    <span className="serif text-3xl font-light tracking-[0.22em] sm:text-4xl">NO</span>
                  </button>
                </motion.div>
                {decisionError && (
                  <p role="alert" className="mt-6 max-w-sm text-sm text-[#e8a399]">
                    {decisionError}
                  </p>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Bottom minimal cinema controls */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-10 sm:px-8 sm:pb-6">
            <div className="pointer-events-auto flex items-center gap-3 sm:gap-5">
              <button
                onClick={() => void togglePlay()}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center text-ivory/80 transition hover:text-gold-soft"
                aria-label={playing ? "Pause" : "Play"}
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
              <div className="relative flex-1">
                <div className="h-[2px] w-full bg-ivory/20">
                  <div
                    className="h-full bg-gold-soft transition-all duration-200"
                    style={{ width: duration > 0 ? `${Math.min(100, (currentTime / duration) * 100)}%` : "0%" }}
                  />
                </div>
                {stage === "main" &&
                  duration > 0 &&
                  config?.chapters.map((ch) => {
                    const leftPct = (ch.timestampSeconds / duration) * 100;
                    if (leftPct <= 0 || leftPct >= 100) return null;
                    return (
                      <span
                        key={ch.number}
                        title={`${ch.number}. ${ch.title}`}
                        className="pointer-events-none absolute top-1/2 h-2 w-px -translate-y-1/2 bg-ivory/45"
                        style={{ left: `${leftPct}%` }}
                      />
                    );
                  })}
              </div>
              <span className="shrink-0 text-[11px] tabular-nums text-ivory/60">
                {formatSeconds(currentTime)} / {formatSeconds(duration || config?.slots[stage === "main" ? "main" : chosenEnding === "YES" ? "yes_ending" : "no_ending"].durationSeconds)}
              </span>
            </div>
          </div>

          {/* Slide-over reference list of the 10 internal creative chapters (NOT separate videos!) */}
          <AnimatePresence>
            {showChapters && config && stage === "main" && (
              <motion.aside
                initial={{ x: "100%" }}
                animate={{ x: 0 }}
                exit={{ x: "100%" }}
                transition={{ duration: 0.45, ease: [0.2, 0.8, 0.2, 1] }}
                className="scroll-thin absolute inset-y-0 right-0 z-40 w-[min(90vw,340px)] overflow-y-auto border-l border-ivory/10 bg-[#0b0a0e]/95 px-6 pb-10 pt-20 backdrop-blur-md"
              >
                <div className="mb-6 flex items-center justify-between">
                  <p className="eyebrow text-[0.58rem] text-gold">Moments inside this film</p>
                  <button
                    onClick={() => setShowChapters(false)}
                    className="eyebrow min-h-[36px] text-[0.55rem] text-ivory/50 hover:text-ivory"
                  >
                    Close
                  </button>
                </div>
                <ol className="divide-y divide-ivory/10">
                  {config.chapters.map((ch) => {
                    const reached = sessionInfo?.completedChapters?.includes(ch.number) || currentTime >= ch.timestampSeconds;
                    const isCurrent = activeChapter?.number === ch.number;
                    return (
                      <li key={ch.number} className="flex items-baseline justify-between gap-3 py-3.5">
                        <div className="flex items-baseline gap-3">
                          <span className={`serif text-lg italic ${isCurrent ? "text-gold-soft" : reached ? "text-ivory/65" : "text-ivory/25"}`}>
                            {String(ch.number).padStart(2, "0")}
                          </span>
                          <span className={`serif text-lg leading-snug ${isCurrent ? "text-ivory" : reached ? "text-ivory/75" : "text-ivory/40"}`}>
                            {ch.title}
                          </span>
                        </div>
                        <span className="shrink-0 text-[10px] tabular-nums text-ivory/40">
                          {formatSeconds(ch.timestampSeconds)}
                        </span>
                      </li>
                    );
                  })}
                </ol>
                <p className="mt-6 text-xs leading-relaxed text-ivory/40">
                  All ten moments play continuously inside one film.
                </p>
              </motion.aside>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
