import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { audio } from "../audio/engine";
import { formatSeconds } from "../lib/api";
import { useApp } from "../state/AppContext";
import { BackButton, TextButton } from "../components/ui";

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={() => {
        audio.tick();
        onChange(!on);
      }}
      className="flex min-h-[48px] w-full items-center justify-between gap-6 border-t border-ivory/10 py-4 text-left first:border-t-0"
    >
      <span>
        <span className="serif block text-xl">{label}</span>
        {hint && <span className="mt-1 block text-xs text-ivory/40">{hint}</span>}
      </span>
      <span className={`relative h-[14px] w-10 shrink-0 border transition ${on ? "border-gold bg-gold/20" : "border-ivory/30"}`}>
        <span className={`absolute top-[2px] h-2 w-2 transition-all duration-300 ${on ? "left-[26px] bg-gold-soft" : "left-[2px] bg-ivory/50"}`} />
      </span>
    </button>
  );
}

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="grid grid-cols-[7rem_1fr_2.5rem] items-center gap-4 border-t border-ivory/10 py-3 first:border-t-0">
      <span className="eyebrow text-[0.58rem] text-ivory/60">{label}</span>
      <input type="range" min={0} max={1} step={0.01} value={value} onChange={(e) => onChange(+e.target.value)} aria-label={label} />
      <span className="text-right text-xs tabular-nums text-ivory/40">{Math.round(value * 100)}</span>
    </label>
  );
}

function Section({ no, title, children }: { no: string; title: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-gold/30 py-10 md:grid-cols-[11rem_1fr] md:gap-10">
      <div>
        <p className="serif text-2xl italic text-gold/70">{no}</p>
        <h2 className="eyebrow mt-2 text-ivory">{title}</h2>
      </div>
      <div className="max-w-xl">{children}</div>
    </section>
  );
}

export function Settings() {
  const { go, settings, setSettings, session, setSession, signOut, serverState } = useApp();
  const set = setSettings;
  const camLabel = {
    unknown: "Not yet asked",
    granted: "Allowed for the face check (released afterwards)",
    declined: "Declined — the camera stays off",
  }[session.cameraConsent];

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0b0a0d]">
      <div className="scroll-thin relative h-full overflow-y-auto">
        <div className="sticky top-0 z-20 flex items-center justify-between bg-gradient-to-b from-[#0b0a0d] to-transparent px-5 py-5 sm:px-10 sm:py-7">
          <BackButton onClick={() => go("hub")} label="Doors" />
          <p className="eyebrow text-ivory/30">III</p>
        </div>
        <div className="mx-auto max-w-5xl px-5 pb-32 sm:px-10">
          <motion.h1
            className="serif mb-10 mt-4 text-[clamp(3rem,9vw,7rem)] font-light leading-[0.9]"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1.1 }}
          >
            Settings<span className="text-gold-soft">.</span>
          </motion.h1>

          <Section no="i" title="Sound & music">
            <Toggle
              on={!settings.muted}
              onChange={(v) => {
                audio.init();
                audio.setEnabled(true);
                if (v) audio.startAmbient("warm");
                set({ muted: !v, soundChoice: v ? "on" : "off" });
              }}
              label="Sound"
              hint="Ambient sound and film playback audio."
            />
            <Slider label="Master" value={settings.master} onChange={(v) => set({ master: v })} />
            <Slider label="Music" value={settings.music} onChange={(v) => set({ music: v })} />
            <Slider label="Effects" value={settings.sfx} onChange={(v) => set({ sfx: v })} />
            <Slider label="Ambience" value={settings.ambient} onChange={(v) => set({ ambient: v })} />
            <div className="pt-3">
              <TextButton
                variant="quiet"
                onClick={() => {
                  audio.init();
                  audio.chime(3);
                }}
              >
                Play a test chime
              </TextButton>
            </div>
          </Section>

          <Section no="ii" title="Subtitles">
            <Toggle
              on={settings.subtitles}
              onChange={(v) => set({ subtitles: v })}
              label="Scene captions"
              hint="Written descriptions and cues shown when available."
            />
          </Section>

          <Section no="iii" title="Accessibility">
            <Toggle
              on={settings.reduceMotion}
              onChange={(v) => set({ reduceMotion: v })}
              label="Reduce motion"
              hint="Softens transitions, particles, and the closing sequence."
            />
            <Toggle on={settings.largeText} onChange={(v) => set({ largeText: v })} label="Larger text" />
            <Toggle on={settings.highContrast} onChange={(v) => set({ highContrast: v })} label="Higher contrast" hint="Brighter text and accents." />
          </Section>

          <Section no="iv" title="Camera & privacy">
            <p className="serif text-xl">{camLabel}</p>
            <p className="mt-3 text-sm leading-relaxed text-ivory/50">
              The camera is used only as a live preview on the verification step and released immediately afterward.
            </p>
            <div className="mt-5">
              <TextButton variant="line" onClick={() => setSession({ cameraConsent: "declined" })}>
                Withdraw camera consent
              </TextButton>
            </div>
          </Section>

          <Section no="v" title="Current session">
            <p className="serif text-xl">{serverState.label ?? session.email ?? "Authorized viewing session"}</p>
            <p className="mt-2 text-sm text-ivory/45">
              Status: <span className="text-gold-soft">{serverState.state}</span>
              {serverState.maxWatchSeconds ? ` · Furthest point: ${formatSeconds(serverState.maxWatchSeconds)}` : ""}
            </p>
            <p className="mt-2 text-sm text-ivory/45">
              Explore Mode: {serverState.state === "active" ? "Unlocked" : "Closed"}
            </p>
            <div className="mt-6 flex flex-wrap gap-x-10 gap-y-3">
              <TextButton variant="line" onClick={signOut}>
                Leave session view
              </TextButton>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}
