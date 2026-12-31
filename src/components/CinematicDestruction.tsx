import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { audio } from "../audio/engine";
import { useApp } from "../state/AppContext";

interface Props {
  onConfirmComplete: () => Promise<void>;
  onFinished: () => void;
}

/**
 * Common cinematic closure sequence executed after either YES or NO ending video.
 * Lightweight 2D Canvas embers/ash — honors reduced-motion preferences.
 * Note: actual access revocation is independently enforced by the backend.
 */
export function CinematicDestruction({ onConfirmComplete, onFinished }: Props) {
  const { settings } = useApp();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const completedRef = useRef(false);
  const [stage, setStage] = useState<"quiet" | "ember" | "spread" | "dark">("quiet");
  const reduced = settings.reduceMotion || (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  useEffect(() => {
    const confirm = () => {
      if (completedRef.current) return;
      completedRef.current = true;
      void onConfirmComplete();
    };

    if (reduced) {
      const t1 = window.setTimeout(() => setStage("dark"), 900);
      const t2 = window.setTimeout(() => {
        confirm();
        onFinished();
      }, 2400);
      return () => {
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    }

    const ts = [
      window.setTimeout(() => {
        setStage("ember");
        audio.fire(true);
      }, 1600),
      window.setTimeout(() => setStage("spread"), 3600),
      window.setTimeout(() => {
        setStage("dark");
        confirm();
      }, 9200),
      window.setTimeout(() => {
        audio.fire(false);
        onFinished();
      }, 11800),
    ];

    return () => {
      ts.forEach(window.clearTimeout);
      audio.fire(false);
    };
  }, [onConfirmComplete, onFinished, reduced]);

  useEffect(() => {
    if (reduced) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    };
    fit();
    window.addEventListener("resize", fit);

    type Particle = {
      x: number;
      y: number;
      vx: number;
      vy: number;
      life: number;
      maxLife: number;
      size: number;
      kind: "ember" | "ash";
    };
    const particles: Particle[] = [];
    const startTime = performance.now();
    let raf = 0;

    const tick = () => {
      const elapsed = (performance.now() - startTime) / 1000;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Intensity curve: quiet -> small ember -> gentle spread -> fade out
      let intensity = 0;
      if (elapsed > 1.5 && elapsed < 3.6) intensity = (elapsed - 1.5) / 2.1 * 0.28;
      else if (elapsed >= 3.6 && elapsed < 7.8) intensity = 0.28 + Math.min(0.72, (elapsed - 3.6) / 3.4);
      else if (elapsed >= 7.8 && elapsed < 11.2) intensity = Math.max(0, 1 - (elapsed - 7.8) / 3.4);

      if (intensity > 0.02) {
        const spawnCount = Math.min(6, Math.ceil(intensity * 5));
        for (let i = 0; i < spawnCount; i++) {
          const isAsh = elapsed > 4.2 && Math.random() < 0.38;
          const spreadWidth = Math.min(1, 0.14 + Math.max(0, elapsed - 1.8) * 0.16);
          const xCenter = w * 0.5 + (Math.random() - 0.5) * w * spreadWidth;
          particles.push({
            x: xCenter,
            y: isAsh ? Math.random() * h * 0.85 : h * (0.58 + Math.random() * 0.44),
            vx: (Math.random() - 0.5) * 1.1,
            vy: isAsh ? -(0.4 + Math.random() * 1.1) : -(1.1 + Math.random() * 2.8) * (0.65 + intensity * 0.65),
            life: 0,
            maxLife: isAsh ? 130 + Math.random() * 80 : 75 + Math.random() * 65,
            size: isAsh ? 1.5 + Math.random() * 3.5 : 2 + Math.random() * 5,
            kind: isAsh ? "ash" : "ember",
          });
        }
      }

      if (particles.length > 220) {
        particles.splice(0, particles.length - 220);
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life++;
        p.x += p.vx + Math.sin(p.life * 0.045 + i) * 0.35;
        p.y += p.vy;
        const t = p.life / p.maxLife;
        if (t >= 1) {
          particles.splice(i, 1);
          continue;
        }
        const alpha = (1 - t) * (p.kind === "ash" ? 0.34 : 0.72);
        if (p.kind === "ash") {
          ctx.fillStyle = `rgba(170, 152, 134, ${alpha})`;
          ctx.fillRect(p.x, p.y, p.size, p.size * 0.7);
        } else {
          const g = Math.floor(195 - t * 140);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (1 - t * 0.5), 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, ${g}, 72, ${alpha})`;
          ctx.fill();
        }
      }

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
    };
  }, [reduced]);

  return (
    <div className="fixed inset-0 z-[95] overflow-hidden bg-[#040304]" role="presentation" aria-hidden="true">
      {/* Subtle burning edge glow */}
      {!reduced && (
        <motion.div
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{
            opacity: stage === "quiet" ? 0 : stage === "ember" ? 0.25 : stage === "spread" ? 0.75 : 0,
          }}
          transition={{ duration: stage === "dark" ? 2.4 : 2.2, ease: "easeInOut" }}
          style={{
            background:
              "radial-gradient(ellipse 65% 42% at 50% 96%, rgba(196,85,45,0.52), rgba(112,38,18,0.22) 50%, transparent 78%), radial-gradient(circle at 50% 62%, rgba(235,172,90,0.16), transparent 40%)",
          }}
        />
      )}

      {/* Single quiet ember */}
      {!reduced && stage === "ember" && (
        <motion.div
          className="absolute left-1/2 top-[62%] h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ffd27d]"
          initial={{ opacity: 0, scale: 0.4 }}
          animate={{ opacity: [0, 1, 0.7, 1], scale: [0.4, 1.3, 0.9, 1.1] }}
          transition={{ duration: 2, ease: "easeInOut" }}
          style={{ boxShadow: "0 0 28px 10px rgba(214,104,48,0.65)" }}
        />
      )}

      {!reduced && <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />}

      {/* Final dark veil */}
      <motion.div
        className="absolute inset-0 bg-[#040304]"
        initial={{ opacity: 0 }}
        animate={{ opacity: stage === "dark" ? 1 : 0 }}
        transition={{ duration: reduced ? 1.2 : 2.4, ease: "easeIn" }}
      />
    </div>
  );
}
