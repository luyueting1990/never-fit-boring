"use client";

import { useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

/** Header account control: sign in / create account with email + password, or sign out. */
export default function Account({ user, syncing }: { user: User | null; syncing: boolean }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const sb = supabase();

  if (!sb) return null; // accounts not configured in this environment

  if (user) {
    return (
      <div className="flex items-center gap-3 text-[12px] uppercase tracking-[0.12em]">
        <span className="hidden normal-case tracking-normal text-muted sm:inline">
          {syncing ? "Syncing…" : user.email}
        </span>
        <button type="button" className="text-muted hover:text-fg" onClick={() => sb.auth.signOut()}>
          Sign out
        </button>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = mode === "signin"
      ? await sb.auth.signInWithPassword({ email, password })
      : await sb.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
    setBusy(false);
    if (res.error) { setMsg(res.error.message); return; }
    if (mode === "signup" && !res.data.session) {
      setMsg("Check your email for a confirmation link, then sign in.");
      return;
    }
    setOpen(false);
    setPassword("");
  };

  return (
    <div className="relative">
      <button
        type="button"
        className="text-[12px] uppercase tracking-[0.14em] text-fg hover:text-accent"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Sign in
      </button>
      {open && (
        <form
          onSubmit={submit}
          className="absolute right-0 top-9 z-20 w-[300px] border border-line bg-bg p-5 shadow-2xl"
        >
          <div className="eyebrow">{mode === "signin" ? "Sign in" : "Create account"}</div>
          <p className="mt-2 text-[13px] text-soft">
            Keep your measurements and saved pieces on every device and in the Chrome plugin.
          </p>
          <label className="mt-4 block">
            <span className="text-[13px] text-muted">Email</span>
            <input className="field" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="mt-3 block">
            <span className="text-[13px] text-muted">Password (8+ characters)</span>
            <input
              className="field"
              type="password"
              minLength={8}
              required
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button type="submit" className="btn-accent mt-5 w-full" disabled={busy}>
            {busy ? "One moment…" : mode === "signin" ? "Sign in" : "Create account"}
          </button>
          {msg && <p className="mt-3 text-[13px] text-warn">{msg}</p>}
          <button
            type="button"
            className="mt-4 text-[13px] text-muted underline underline-offset-4 hover:text-fg"
            onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setMsg(null); }}
          >
            {mode === "signin" ? "New here? Create an account" : "Have an account? Sign in"}
          </button>
        </form>
      )}
    </div>
  );
}
