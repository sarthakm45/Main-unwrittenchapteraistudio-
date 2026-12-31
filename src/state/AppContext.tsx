import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { audio } from "../audio/engine";
import { api, setVisitorBearerToken } from "../lib/api";
import type { VisitorSessionState } from "../types/app";

export type Phase =
  | "intro"
  | "invite"
  | "camera"
  | "siIntro"
  | "hub"
  | "story"
  | "chapter"
  | "explore"
  | "settings"
  | "ending"
  | "deleted";

export interface Settings {
  master: number;
  music: number;
  sfx: number;
  ambient: number;
  muted: boolean;
  subtitles: boolean;
  reduceMotion: boolean;
  largeText: boolean;
  highContrast: boolean;
  soundChoice: "ask" | "on" | "off";
}

export interface Progress {
  completed: number[];
  resume: { chapter: number; scene: number } | null;
}

export interface Session {
  email: string | null;
  invitationChecked: boolean;
  cameraConsent: "unknown" | "granted" | "declined";
}

const DEFAULT_SETTINGS: Settings = {
  master: 0.8,
  music: 0.8,
  sfx: 0.8,
  ambient: 0.7,
  muted: false,
  subtitles: true,
  reduceMotion: false,
  largeText: false,
  highContrast: false,
  soundChoice: "ask",
};

const LS_SETTINGS = "ouc.settings.v1";

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

interface Ctx {
  phase: Phase;
  go: (p: Phase) => void;
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
  progress: Progress;
  completeChapter: (n: number) => void;
  setResume: (r: Progress["resume"]) => void;
  resetProgress: () => void;
  simulateProgress: (count: number) => void;
  session: Session;
  setSession: (patch: Partial<Session>) => void;
  signOut: () => void;
  activeChapter: number;
  playChapter: (n: number, fromScene?: number) => void;
  startScene: number;
  exploreUnlocked: boolean;
  // Real backend-enforced visitor session state
  authChecked: boolean;
  serverState: VisitorSessionState;
  setAuthenticatedVisitor: (state: VisitorSessionState, token?: string) => void;
  refreshSessionStatus: () => Promise<VisitorSessionState>;
  markExploreUnlocked: (unlocked: boolean, completedChapters?: number[]) => void;
  markSessionCompleted: () => void;
}

const AppCtx = createContext<Ctx | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>("intro");
  const [settings, setSettingsState] = useState<Settings>(() => load(LS_SETTINGS, DEFAULT_SETTINGS));
  const [progress, setProgress] = useState<Progress>({ completed: [], resume: null });
  const [session, setSessionState] = useState<Session>({ email: null, invitationChecked: false, cameraConsent: "unknown" });
  const [activeChapter, setActiveChapter] = useState(1);
  const [startScene, setStartScene] = useState(0);
  const [authChecked, setAuthChecked] = useState(false);
  const [serverState, setServerStateRaw] = useState<VisitorSessionState>({ state: "none" });
  const serverStateRef = useRef<VisitorSessionState>(serverState);

  const setServerState = useCallback(
    (next: VisitorSessionState | ((prev: VisitorSessionState) => VisitorSessionState)) => {
      setServerStateRaw((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        serverStateRef.current = resolved;
        return resolved;
      });
    },
    [],
  );

  useEffect(() => {
    localStorage.setItem(LS_SETTINGS, JSON.stringify(settings));
    audio.setVolumes(settings);
    const root = document.documentElement;
    root.classList.toggle("lg-text", settings.largeText);
    root.classList.toggle("hc", settings.highContrast);
    root.classList.toggle("rm", settings.reduceMotion);
  }, [settings]);

  const refreshSessionStatus = useCallback(async (): Promise<VisitorSessionState> => {
    try {
      const res = await api.get<VisitorSessionState & { authenticated: boolean }>("/api/session/status", "visitor");
      serverStateRef.current = res;
      setServerState(res);
      if (res.state === "completed") {
        setVisitorBearerToken(null);
        setSessionState((s) => ({ ...s, invitationChecked: false }));
        setPhase("deleted");
      } else if (res.authenticated && res.state === "active") {
        setSessionState((s) => ({ ...s, email: res.label ?? s.email, invitationChecked: true }));
        setProgress({ completed: res.completedChapters ?? [], resume: null });
      } else {
        setVisitorBearerToken(null);
        setSessionState((s) => ({ ...s, invitationChecked: false }));
      }
      return res;
    } catch {
      const fallback: VisitorSessionState = { state: "none" };
      serverStateRef.current = fallback;
      setServerState(fallback);
      return fallback;
    } finally {
      setAuthChecked(true);
    }
  }, [setServerState]);

  useEffect(() => {
    void refreshSessionStatus();
  }, [refreshSessionStatus]);

  const go = useCallback(
    (p: Phase) => {
      const currentState = serverStateRef.current.state;
      // Never allow navigating away from a completed session
      if (currentState === "completed") {
        setPhase("deleted");
        return;
      }
      // Enforce auth guard for protected visitor phases
      const protectedPhases: Phase[] = ["camera", "siIntro", "hub", "story", "chapter", "explore", "settings", "ending"];
      if (protectedPhases.includes(p) && currentState !== "active") {
        setPhase("invite");
        return;
      }
      setPhase(p);
    },
    [],
  );

  const setSettings = useCallback((patch: Partial<Settings>) => setSettingsState((s) => ({ ...s, ...patch })), []);
  const setSession = useCallback((patch: Partial<Session>) => setSessionState((s) => ({ ...s, ...patch })), []);

  const setAuthenticatedVisitor = useCallback(
    (st: VisitorSessionState, token?: string) => {
      if (token) setVisitorBearerToken(token);
      serverStateRef.current = st;
      setServerState(st);
      setSessionState((s) => ({ ...s, email: st.label ?? "Authorized Visitor", invitationChecked: true }));
      setProgress({ completed: st.completedChapters ?? [], resume: null });
    },
    [setServerState],
  );

  const markExploreUnlocked = useCallback(
    (unlocked: boolean, completedChapters?: number[]) => {
      setServerState((prev) => ({
        ...prev,
        exploreUnlocked: unlocked,
        completedChapters: completedChapters ?? prev.completedChapters,
      }));
      if (completedChapters) {
        setProgress((p) => ({ ...p, completed: completedChapters }));
      }
    },
    [setServerState],
  );

  const markSessionCompleted = useCallback(() => {
    setVisitorBearerToken(null);
    const completedState: VisitorSessionState = { state: "completed", message: "This Website Has Been Deleted." };
    serverStateRef.current = completedState;
    setServerState(completedState);
    setSessionState({ email: null, invitationChecked: false, cameraConsent: "unknown" });
    setPhase("deleted");
  }, [setServerState]);

  const completeChapter = useCallback(
    (n: number) =>
      setProgress((p) => ({
        completed: p.completed.includes(n) ? p.completed : [...p.completed, n].sort((a, b) => a - b),
        resume: null,
      })),
    [],
  );
  const setResume = useCallback((resume: Progress["resume"]) => setProgress((p) => ({ ...p, resume })), []);
  const resetProgress = useCallback(() => setProgress({ completed: [], resume: null }), []);
  // Disabled in production mode — Explore unlock is enforced server-side only
  const simulateProgress = useCallback((_count: number) => {
    void _count;
  }, []);

  const signOut = useCallback(() => {
    void api.post("/api/auth/visitor-logout", undefined, "visitor").catch(() => {});
    setVisitorBearerToken(null);
    setSessionState({ email: null, invitationChecked: false, cameraConsent: "unknown" });
    const currentState = serverStateRef.current.state;
    if (currentState !== "completed") {
      const next: VisitorSessionState = { state: "none" };
      serverStateRef.current = next;
      setServerState(next);
    }
    setPhase((prev) => (currentState === "completed" || prev === "deleted" ? "deleted" : "invite"));
  }, [setServerState]);

  const playChapter = useCallback((n: number, fromScene = 0) => {
    if (serverStateRef.current.state !== "active") {
      setPhase("invite");
      return;
    }
    setActiveChapter(n);
    setStartScene(fromScene);
    setPhase("chapter");
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      phase,
      go,
      settings,
      setSettings,
      progress,
      completeChapter,
      setResume,
      resetProgress,
      simulateProgress,
      session,
      setSession,
      signOut,
      activeChapter,
      playChapter,
      startScene,
      // Strictly driven by active backend session — no 5-chapter lock
      exploreUnlocked: serverState.state === "active",
      authChecked,
      serverState,
      setAuthenticatedVisitor,
      refreshSessionStatus,
      markExploreUnlocked,
      markSessionCompleted,
    }),
    [
      phase,
      go,
      settings,
      setSettings,
      progress,
      completeChapter,
      setResume,
      resetProgress,
      simulateProgress,
      session,
      setSession,
      signOut,
      activeChapter,
      playChapter,
      startScene,
      serverState,
      authChecked,
      setAuthenticatedVisitor,
      refreshSessionStatus,
      markExploreUnlocked,
      markSessionCompleted,
    ],
  );
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

export function useApp() {
  const c = useContext(AppCtx);
  if (!c) throw new Error("useApp outside provider");
  return c;
}
