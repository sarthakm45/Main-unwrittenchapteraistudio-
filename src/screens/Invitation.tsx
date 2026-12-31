import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { audio } from "../audio/engine";
import { api, ApiError } from "../lib/api";
import { useApp } from "../state/AppContext";
import { Motes, TextButton } from "../components/ui";
import type { VisitorSessionState } from "../types/app";

const STEPS = ["Opening the invitation", "Verifying session password", "Authorizing your private session"];

function Envelope({ onOpen }: { onOpen: () => void }) {
  return (
    <motion.button
      onClick={() => {
        audio.init();
        audio.chime(2);
        onOpen();
      }}
      className="group relative block w-[min(78vw,420px)]"
      initial={{ opacity: 0, y: 30, rotate: -2 }}
      animate={{ opacity: 1, y: 0, rotate: -2 }}
      exit={{ opacity: 0, y: 80, scale: 0.9, transition: { duration: 0.9 } }}
      transition={{ duration: 1.8, ease: [0.2, 0.7, 0.2, 1] }}
      aria-label="Break the seal"
    >
      <svg viewBox="0 0 420 280" className="w-full drop-shadow-[0_30px_50px_rgba(0,0,0,0.8)]">
        <defs>
          <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#efe4cc" />
            <stop offset="1" stopColor="#d6c8a8" />
          </linearGradient>
          <radialGradient id="wax" cx="35%" cy="30%">
            <stop offset="0" stopColor="#e2c27a" />
            <stop offset="0.6" stopColor="#a9863f" />
            <stop offset="1" stopColor="#6b5124" />
          </radialGradient>
        </defs>
        <rect x="4" y="4" width="412" height="272" fill="url(#paper)" />
        <path d="M4 4 L210 160 L416 4" fill="#e3d6b9" stroke="#bfae88" strokeWidth="1" />
        <path d="M4 276 L160 128 M416 276 L260 128" stroke="#c9b993" strokeWidth="1" />
        <g className="transition-transform duration-700 group-hover:scale-110" style={{ transformOrigin: "210px 160px" }}>
          <circle cx="210" cy="160" r="34" fill="url(#wax)" />
          <circle cx="210" cy="160" r="26" fill="none" stroke="#6b5124" strokeWidth="1.2" opacity="0.7" />
          <path d="M200 170 C 196 150, 214 146, 212 158 S 224 176, 220 150" stroke="#4a3716" strokeWidth="2.2" fill="none" strokeLinecap="round" />
        </g>
      </svg>
      <span className="eyebrow mt-10 block text-center text-ivory/55 transition group-hover:text-ivory">Break the seal</span>
    </motion.button>
  );
}

export function Invitation() {
  const { go, setAuthenticatedVisitor, markSessionCompleted, serverState } = useApp();
  const [opened, setOpened] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [step, setStep] = useState(-1);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [];
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.trim().length < 4) {
      setError("Please enter the single-session password provided on your invitation.");
      return;
    }

    audio.init();
    setSubmitting(true);
    setStep(0);

    try {
      const res = await api.post<VisitorSessionState & { authenticated: boolean; token?: string }>(
        "/api/auth/visitor-login",
        { password: password.trim() },
      );

      setStep(1);
      audio.chime(2);
      setAuthenticatedVisitor(res, res.token);

      timersRef.current.push(
        window.setTimeout(() => {
          setStep(2);
          audio.chime(4);
        }, 550),
      );
      timersRef.current.push(
        window.setTimeout(() => {
          go("camera");
        }, 1250),
      );
    } catch (err) {
      setSubmitting(false);
      setStep(-1);
      if (err instanceof ApiError) {
        if (err.state === "completed") {
          markSessionCompleted();
          return;
        }
        setError(err.message);
      } else {
        setError("Could not reach the server. Please check your connection and try again.");
      }
    }
  };

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-night">
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 60% 70% at 78% 12%, rgba(185,154,91,0.22), transparent 60%), radial-gradient(ellipse 80% 60% at 10% 100%, rgba(80,40,50,0.35), transparent 60%)",
        }}
      />
      <Motes count={30} />
      <div className="serif pointer-events-none absolute -left-4 bottom-[-4vw] select-none text-[24vw] font-light leading-none text-ivory/[0.035]">
        Private
      </div>

      <div className="absolute left-5 top-5 sm:left-10 sm:top-8">
        <p className="eyebrow text-gold/80">Private Invitation</p>
      </div>
      <div className="absolute right-5 top-5 text-right sm:right-10 sm:top-8">
        <a href="/admin" className="eyebrow text-ivory/25 transition hover:text-gold-soft">
          Admin Studio
        </a>
      </div>

      <AnimatePresence mode="wait">
        {!opened ? (
          <div key="env" className="relative z-10 flex flex-col items-center">
            <Envelope onOpen={() => setOpened(true)} />
            {serverState.state === "active" && (
              <div className="mt-7">
                <TextButton
                  variant="solid"
                  onClick={() => {
                    audio.init();
                    audio.chime(3);
                    go("camera");
                  }}
                >
                  Continue your session
                </TextButton>
              </div>
            )}
            {(serverState.state === "revoked" || serverState.state === "expired") && (
              <p className="serif mt-6 max-w-sm px-6 text-center text-base italic text-[#e8a399]">
                {serverState.message}
              </p>
            )}
          </div>
        ) : (
          <motion.div
            key="letter"
            className="relative z-10 flex max-h-full w-full justify-center overflow-y-auto px-4 py-16 no-scrollbar sm:px-8"
            initial={{ opacity: 0, y: 120 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1.5, ease: [0.2, 0.7, 0.2, 1] }}
          >
            <div className="my-auto grid w-full max-w-5xl gap-8 lg:grid-cols-[1fr_1.05fr] lg:gap-16">
              <div className="flex flex-col justify-center lg:pr-6">
                <p className="eyebrow mb-6 text-gold">A single viewing</p>
                <h2 className="serif text-[clamp(2.4rem,6vw,5rem)] font-light leading-[0.98]">
                  You were <em className="text-gold-soft">invited</em>
                  <br />
                  into a story.
                </h2>
                <p className="serif mt-6 max-w-md text-lg italic text-ivory/60 sm:text-xl">
                  Not to browse, not to scroll. To walk through something that really happened — once, quietly, with a guide who will not tell you everything.
                </p>
                <p className="eyebrow mt-10 hidden text-ivory/30 lg:block">Single-session access · Verified server-side</p>
              </div>

              <form
                onSubmit={submit}
                className="relative -rotate-[0.6deg] bg-paper p-7 text-ink shadow-[0_40px_80px_rgba(0,0,0,0.7)] sm:p-10"
                style={{
                  backgroundImage:
                    "linear-gradient(180deg, rgba(255,255,255,0.35), transparent 30%), repeating-linear-gradient(0deg, rgba(0,0,0,0.018) 0 2px, transparent 2px 4px)",
                }}
              >
                <div
                  className="absolute right-5 top-5 h-10 w-10 rounded-full bg-[radial-gradient(circle_at_35%_30%,#e2c27a,#8c6c2e)] opacity-90 shadow-md"
                  aria-hidden
                />
                <p className="eyebrow text-ink/50">Enter your session pass</p>
                <h3 className="serif mt-2 text-3xl font-medium sm:text-4xl">To whoever holds this letter</h3>
                <div className="mt-8 space-y-6">
                  <label className="block">
                    <span className="eyebrow text-ink/55">Single-session password</span>
                    <input
                      type="password"
                      value={password}
                      autoComplete="off"
                      disabled={submitting}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="XXXX-XXXX-XXXX-XXXX"
                      className="serif mt-2 w-full border-0 border-b border-ink/35 bg-transparent py-2.5 text-2xl tracking-[0.14em] text-ink outline-none transition focus:border-ink placeholder:text-ink/25 disabled:opacity-60"
                    />
                  </label>
                  {error && (
                    <p role="alert" className="border-l-2 border-[#8a2f2a] pl-3 text-xs leading-relaxed text-[#7c2621]">
                      {error}
                    </p>
                  )}
                </div>

                <div className="mt-8 min-h-[3.5rem]">
                  {step < 0 ? (
                    <button
                      type="submit"
                      disabled={submitting}
                      className="eyebrow min-h-[48px] bg-ink px-7 py-4 text-ivory transition hover:bg-[#2a2320] disabled:opacity-50"
                    >
                      Open the door
                    </button>
                  ) : (
                    <ul className="space-y-2">
                      {STEPS.map((s, i) => (
                        <motion.li
                          key={s}
                          className="flex items-center gap-3 text-sm"
                          initial={{ opacity: 0, x: -8 }}
                          animate={{ opacity: i <= step ? 1 : 0.15, x: 0 }}
                        >
                          <span
                            className={`inline-block h-2 w-2 rounded-full ${
                              i < step || step === STEPS.length - 1 ? "bg-[#4f7a55]" : "animate-pulse bg-gold"
                            }`}
                          />
                          {s}
                        </motion.li>
                      ))}
                    </ul>
                  )}
                </div>

                <p className="mt-6 border-t border-ink/15 pt-4 text-[11px] leading-relaxed text-ink/55">
                  Each password opens one private session and cannot be reused once started or completed.
                </p>
              </form>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {opened && step < 0 && (
        <div className="absolute bottom-5 left-5 z-20 sm:bottom-8 sm:left-10">
          <TextButton variant="quiet" onClick={() => setOpened(false)}>
            Close the letter
          </TextButton>
        </div>
      )}
    </div>
  );
}
