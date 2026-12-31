import { useState } from "react";
import { Shield, Lock, ArrowLeft } from "lucide-react";
import { api, ApiError, setAdminBearerToken } from "../lib/api";
import type { AdminUser } from "../types/app";

interface Props {
  needsSetup: boolean;
  envConfigured: boolean;
  onAuthenticated: (admin: AdminUser) => void;
}

export function AdminAuthGate({ needsSetup, envConfigured, onAuthenticated }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("Primary Administrator");
  const [secEmail, setSecEmail] = useState("");
  const [secName, setSecName] = useState("Brother (Secondary Admin)");
  const [secPassword, setSecPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api.post<{ token: string; admin: AdminUser }>("/api/admin/login", {
        email: email.trim(),
        password,
      });
      setAdminBearerToken(res.token);
      onAuthenticated(res.admin);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign in failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api.post<{ token: string; admin: AdminUser }>("/api/admin/bootstrap", {
        primaryEmail: email.trim(),
        primaryName: displayName.trim(),
        primaryPassword: password,
        secondaryEmail: secEmail.trim() || undefined,
        secondaryName: secName.trim() || undefined,
        secondaryPassword: secPassword || undefined,
      });
      setAdminBearerToken(res.token);
      onAuthenticated(res.admin);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Setup failed. Please review your entries.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full w-full flex-col overflow-y-auto bg-ink px-4 py-8 text-ivory sm:px-6">
      <div className="mx-auto mb-6 flex w-full max-w-md items-center justify-between">
        <a
          href="/"
          className="inline-flex min-h-[40px] items-center gap-2 text-xs tracking-[0.22em] uppercase text-ivory/55 transition hover:text-ivory"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Visitor site
        </a>
        <span className="inline-flex items-center gap-1.5 text-[10px] tracking-[0.28em] uppercase text-gold/80">
          <Shield className="h-3.5 w-3.5" />
          Protected
        </span>
      </div>

      <div className="my-auto mx-auto w-full max-w-md border border-ivory/10 bg-night p-6 sm:p-8">
        <p className="eyebrow text-[0.6rem] text-gold">Our Unwritten Chapter</p>
        <h1 className="serif mt-2 text-4xl font-light leading-tight">
          {needsSetup ? "Admin Studio Setup" : "Admin Studio"}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ivory/55">
          {needsSetup
            ? "First-run setup for the two authorized administrators. Credentials are salted and hashed on the server — this form locks permanently once claimed."
            : envConfigured
              ? "Sign in with your configured administrator email and passcode."
              : "Sign in to manage Story Mode videos, single-session passes, and Explore experiences."}
        </p>

        {needsSetup ? (
          <form onSubmit={handleBootstrap} className="mt-6 space-y-4">
            <div className="space-y-3 border-b border-ivory/10 pb-5">
              <p className="eyebrow text-[0.58rem] text-gold-soft">Primary Administrator</p>
              <label className="block">
                <span className="mb-1 block text-xs text-ivory/65">Display name</span>
                <input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                  className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-ivory/65">Email</span>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="creator@example.com"
                  className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-ivory/65">Password (min 10 characters)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={10}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                />
              </label>
            </div>

            <div className="space-y-3">
              <p className="eyebrow text-[0.58rem] text-ivory/55">Secondary Administrator (optional now)</p>
              <label className="block">
                <span className="mb-1 block text-xs text-ivory/55">Display name</span>
                <input
                  value={secName}
                  onChange={(e) => setSecName(e.target.value)}
                  className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-ivory/55">Email</span>
                <input
                  type="email"
                  value={secEmail}
                  onChange={(e) => setSecEmail(e.target.value)}
                  placeholder="brother@example.com"
                  className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-ivory/55">Password (min 10 characters)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={secPassword}
                  onChange={(e) => setSecPassword(e.target.value)}
                  className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
                />
              </label>
            </div>

            {error && (
              <p role="alert" className="border-l-2 border-ember pl-3 text-xs text-[#f0a599]">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="eyebrow flex min-h-[48px] w-full items-center justify-center gap-2 bg-ivory text-ink transition hover:bg-gold-soft disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" />
              {busy ? "Securing accounts…" : "Complete Admin Setup"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <label className="block">
              <span className="mb-1 block text-xs text-ivory/65">Administrator email</span>
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@example.com"
                className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-ivory/65">Password</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="min-h-[44px] w-full border border-ivory/15 bg-char px-3 text-sm text-ivory outline-none focus:border-gold"
              />
            </label>

            {error && (
              <p role="alert" className="border-l-2 border-ember pl-3 text-xs text-[#f0a599]">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="eyebrow flex min-h-[48px] w-full items-center justify-center gap-2 bg-ivory text-ink transition hover:bg-gold-soft disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" />
              {busy ? "Verifying…" : "Sign in"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
