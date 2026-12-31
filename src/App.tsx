import { Suspense, lazy, useEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { AppProvider, useApp, type Phase } from "./state/AppContext";
import { audio } from "./audio/engine";
import { Grain } from "./components/ui";
import { Companion } from "./components/Companion";
import { Intro } from "./screens/Intro";
import { Invitation } from "./screens/Invitation";
import { CameraCheck } from "./screens/CameraCheck";
import { SiIntro } from "./screens/SiIntro";
import { Hub } from "./screens/Hub";
import { StoryMode } from "./screens/StoryMode";
import { Explore } from "./screens/Explore";
import { Settings } from "./screens/Settings";
import { Ending } from "./screens/Ending";
import { DeletedScreen } from "./screens/DeletedScreen";
import { Chapter01 } from "./chapter/Chapter01";

const AdminStudio = lazy(() =>
  import("./admin/AdminStudio").then((m) => ({ default: m.AdminStudio })),
);

const SCREENS: Record<Phase, () => React.JSX.Element> = {
  intro: Intro,
  invite: Invitation,
  camera: CameraCheck,
  siIntro: SiIntro,
  hub: Hub,
  story: StoryMode,
  chapter: Chapter01,
  explore: Explore,
  settings: Settings,
  ending: Ending,
  deleted: DeletedScreen,
};

const WITH_COMPANION: Phase[] = ["hub", "story", "explore", "settings"];
const MOOD: Partial<Record<Phase, "dark" | "warm" | "bright">> = {
  invite: "dark",
  camera: "dark",
  siIntro: "warm",
  hub: "warm",
  story: "dark",
  explore: "dark",
  settings: "dark",
};

function useIsAdminRoute() {
  const [isAdmin, setIsAdmin] = useState(() =>
    typeof window !== "undefined" ? window.location.pathname.startsWith("/admin") : false,
  );
  useEffect(() => {
    const onPop = () => setIsAdmin(window.location.pathname.startsWith("/admin"));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return isAdmin;
}

function VisitorShell() {
  const { phase, settings, authChecked, serverState } = useApp();
  const effectivePhase: Phase = serverState.state === "completed" ? "deleted" : phase;
  const Screen = SCREENS[effectivePhase];

  useEffect(() => {
    const m = MOOD[effectivePhase];
    if (m) audio.setMood(m);
    if (
      effectivePhase !== "intro" &&
      effectivePhase !== "ending" &&
      effectivePhase !== "deleted" &&
      effectivePhase !== "story" &&
      audio.ready &&
      !settings.muted
    ) {
      audio.startAmbient(m ?? "dark");
    }
    if (effectivePhase === "story" || effectivePhase === "deleted") {
      audio.stopAmbient();
    }
  }, [effectivePhase, settings.muted]);

  if (!authChecked) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-ink">
        <p className="eyebrow text-ivory/40">Opening…</p>
      </div>
    );
  }

  if (effectivePhase === "deleted") {
    return <DeletedScreen />;
  }

  return (
    <MotionConfig reducedMotion={settings.reduceMotion ? "always" : "user"}>
      <div className="relative h-full w-full overflow-hidden bg-ink">
        <AnimatePresence mode="wait">
          <motion.div
            key={effectivePhase}
            className="absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.75, ease: "easeInOut" }}
          >
            <Screen />
          </motion.div>
        </AnimatePresence>
        {WITH_COMPANION.includes(effectivePhase) && <Companion />}
        <Grain />
      </div>
    </MotionConfig>
  );
}

export default function App() {
  const isAdminRoute = useIsAdminRoute();

  // Admin Studio is completely independent from visitor session closure
  if (isAdminRoute) {
    return (
      <Suspense
        fallback={
          <div className="flex h-full w-full items-center justify-center bg-ink text-ivory">
            <p className="eyebrow text-gold/80">Loading Admin Studio…</p>
          </div>
        }
      >
        <AdminStudio />
      </Suspense>
    );
  }

  return (
    <AppProvider>
      <VisitorShell />
    </AppProvider>
  );
}
