"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { LIMITS } from "@/lib/types";
import { PhoneVerify } from "./phone-verify";
import { ForgotPassword } from "./forgot-password";

const ERRORS: Record<string, string> = {
  google_off: "Google sign-in isn't set up on this server yet.",
  google_failed: "Couldn't sign in with Google. Please try again.",
  google_expired: "That took too long. Please try again.",
  google_cancelled: "Google sign-in was cancelled.",
};

/** Continue with Google, or the username/password form: both work for every account. */
export function AuthForm({ mode, error: initialError, add }: { mode: "login" | "signup"; error?: string; add?: string }) {
  const isSignup = mode === "signup";
  const invite = add ? `?add=${encodeURIComponent(add)}` : "";
  const router = useRouter();
  const [form, setForm] = useState({ name: "", username: "", password: "" });
  const [error, setError] = useState(initialError ? (ERRORS[initialError] ?? "Something went wrong") : "");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** After signing up: add a phone so people who know you can find you. */
  const [phoneStep, setPhoneStep] = useState(false);
  /** Logged out and forgot the password: reset it with a texted code. */
  const [forgot, setForgot] = useState(false);
  // False in the server HTML; true once the page's code has loaded.
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const enterApp = () => {
    router.replace(`/${invite}`);
    router.refresh();
  };

  const submit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSignup ? { ...form, username: form.username.trim().replace(/^@/, "") } : { username: form.username.trim().replace(/^@/, ""), password: form.password }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        setError((await res.json().catch(() => null))?.error ?? "Something went wrong");
        setBusy(false);
        return;
      }
      if (isSignup) {
        setBusy(false);
        setPhoneStep(true);
        return;
      }
      enterApp();
    } catch (err) {
      setError(
        err instanceof DOMException && err.name === "TimeoutError"
          ? "The server is taking too long to respond. Please try again."
          : "Can't reach the server. Check your connection.",
      );
      setBusy(false);
    }
  };

  const field =
    "h-12 w-full rounded-full bg-ui-field px-5 text-[14px] text-white ring-1 ring-white/15 placeholder:text-white/35 focus:outline-none focus:ring-white/35 transition";

  return (
    <main className="scale-80 flex h-dvh flex-col overflow-y-auto bg-black text-white lg:items-center lg:justify-center lg:p-6">
      <div className="flex w-full flex-1 flex-col lg:max-w-[420px] lg:flex-none lg:overflow-hidden lg:rounded-[32px] lg:bg-ui-base lg:ring-1 lg:ring-white/10">
        <header className="gradient-home rounded-b-[30px] px-6 pb-8 pt-[max(env(safe-area-inset-top),28px)] lg:rounded-[28px] lg:m-2 lg:pt-8">
          <p className="text-[13px] font-semibold tracking-wide text-white/80">deChat</p>
          <h1 className="mt-10 text-[40px] font-semibold leading-[1.02] tracking-[-0.035em]">
            {isSignup ? (
              <>
                Join the
                <br />
                Conversation
              </>
            ) : (
              <>
                Let&apos;s Stay
                <br />
                Connected
              </>
            )}
          </h1>
          <p className="mt-3 text-[14px] text-white/80">{isSignup ? "Create an account to start chatting." : "Chat, call and play with the people you know."}</p>
        </header>

        {phoneStep ? (
          <div className="flex flex-1 flex-col gap-3 px-6 pb-[max(env(safe-area-inset-bottom),28px)] pt-7">
            <div className="px-1">
              <p className="text-[17px] font-semibold">Add your phone number</p>
              <p className="mt-1 text-[13px] leading-relaxed text-white/60">
                deChat doesn&apos;t list people. Friends find you by your exact @username, or by your number if they have it.
              </p>
            </div>
            <PhoneVerify onVerified={enterApp} />
            <button onClick={enterApp} className="mt-auto pt-4 text-[13px] text-white/55 underline-offset-2 hover:underline lg:mt-2">
              Skip for now
            </button>
          </div>
        ) : forgot ? (
          <ForgotPassword onDone={enterApp} onBack={() => setForgot(false)} />
        ) : (
          <div className="flex flex-1 flex-col gap-3 px-6 pb-[max(env(safe-area-inset-bottom),28px)] pt-7">
            <a
              href={`/api/auth/google${invite}`}
              onClick={() => setLeaving(true)}
              aria-disabled={leaving}
              className={`flex h-12 items-center justify-center gap-3 rounded-full bg-white text-[15px] font-semibold text-black transition hover:bg-white/90 active:scale-[0.99] ${leaving ? "pointer-events-none opacity-60" : ""}`}
            >
              <GoogleLogo />
              {leaving ? "Opening Google…" : isSignup ? "Sign up with Google" : "Continue with Google"}
            </a>

            <div className="my-1 flex items-center gap-3 text-[12px] text-white/40" aria-hidden="true">
              <span className="h-px flex-1 bg-white/10" />
              {isSignup ? "or sign up with a username" : "or log in with your username"}
              <span className="h-px flex-1 bg-white/10" />
            </div>

            <form onSubmit={submit} className="flex flex-col gap-3">
              {isSignup && (
                <input
                  className={field}
                  placeholder="Your name"
                  autoComplete="name"
                  required
                  maxLength={LIMITS.nameMax}
                  value={form.name}
                  onChange={set("name")}
                  aria-label="Your name"
                />
              )}
              <input
                className={field}
                placeholder="Username"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                maxLength={21}
                pattern={isSignup ? "@?[A-Za-z0-9_.]{3,20}" : undefined}
                title={isSignup ? "3–20 letters, numbers, _ or ." : undefined}
                value={form.username}
                onChange={set("username")}
                aria-label="Username"
              />
              <input
                className={field}
                type="password"
                placeholder={isSignup ? `Password (min ${LIMITS.passwordMin} characters)` : "Password"}
                autoComplete={isSignup ? "new-password" : "current-password"}
                required
                minLength={isSignup ? LIMITS.passwordMin : 1}
                maxLength={LIMITS.passwordMax}
                value={form.password}
                onChange={set("password")}
                aria-label="Password"
              />

              {!isSignup && (
                <button
                  type="button"
                  onClick={() => {
                    setForgot(true);
                    setError("");
                  }}
                  className="-mt-1 self-end px-2 text-[12.5px] text-white/55 underline-offset-2 hover:underline"
                >
                  Forgot password?
                </button>
              )}

              {error && (
                <p role="alert" className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-[13px] text-red-200 ring-1 ring-red-400/20">
                  {error}
                </p>
              )}

              <button
                disabled={busy || !hydrated}
                className="h-12 rounded-full bg-white/10 text-[15px] font-semibold text-white ring-1 ring-white/15 transition hover:bg-white/15 active:scale-[0.99] disabled:opacity-60"
              >
                {!hydrated ? "Loading…" : busy ? (isSignup ? "Creating account…" : "Logging in…") : isSignup ? "Create account" : "Log in"}
              </button>
            </form>

            <p className="mt-auto pt-6 text-center text-[13px] text-white/50 lg:mt-3 lg:pt-3">
              {isSignup ? "Already have an account? " : "New here? "}
              <Link href={`${isSignup ? "/login" : "/signup"}${invite}`} className="font-medium text-[var(--accent)] hover:underline">
                {isSignup ? "Log in" : "Create an account"}
              </Link>
            </p>
            <p className="text-center text-[11.5px] text-white/40">
              By continuing you agree to our{" "}
              <a href="/terms" className="underline underline-offset-2 hover:text-white/70">
                Terms
              </a>{" "}
              and{" "}
              <a href="/privacy" className="underline underline-offset-2 hover:text-white/70">
                Privacy Policy
              </a>
              .
            </p>
          </div>
        )}
      </div>
    </main>
  );
}

function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
