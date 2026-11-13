"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { LIMITS } from "@/lib/types";
import { PhoneVerify } from "./phone-verify";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const isSignup = mode === "signup";
  const router = useRouter();
  const [form, setForm] = useState({ name: "", username: "", email: "", password: "" });
  /** After signing up: add a phone so people who know you can find you. */
  const [phoneStep, setPhoneStep] = useState(false);
  const enterApp = () => {
    router.replace(`/${inviteQuery()}`);
    router.refresh();
  };
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // False in the server HTML; true once the page's code has loaded and the form can submit.
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSignup ? form : { username: form.username, password: form.password }),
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
    "h-12 w-full rounded-full bg-[#0f0f10] px-5 text-[14px] text-white ring-1 ring-white/15 placeholder:text-white/35 focus:outline-none focus:ring-white/35 transition";

  return (
    <main className="scale-80 flex h-dvh flex-col overflow-y-auto bg-black text-white lg:items-center lg:justify-center lg:p-6">
      <div className="flex w-full flex-1 flex-col lg:max-w-[420px] lg:flex-none lg:overflow-hidden lg:rounded-[32px] lg:bg-[#08080a] lg:ring-1 lg:ring-white/10">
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
          <p className="mt-3 text-[14px] text-white/80">{isSignup ? "Create an account to start chatting." : "Welcome back. Log in to your chats."}</p>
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
        ) : (
        <form onSubmit={submit} className="flex flex-1 flex-col gap-3 px-6 pb-[max(env(safe-area-inset-bottom),28px)] pt-7">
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
            minLength={3}
            maxLength={20}
            pattern={isSignup ? "[A-Za-z0-9_.]{3,20}" : undefined}
            title={isSignup ? "3–20 letters, numbers, _ or ." : undefined}
            value={form.username}
            onChange={set("username")}
            aria-label="Username"
          />
          {isSignup && (
            <input
              className={field}
              type="email"
              placeholder="Email"
              autoComplete="email"
              autoCapitalize="none"
              required
              maxLength={254}
              value={form.email}
              onChange={set("email")}
              aria-label="Email"
            />
          )}
          <input
            className={field}
            type="password"
            placeholder={isSignup ? `Password (min ${LIMITS.passwordMin} characters)` : "Password"}
            autoComplete={isSignup ? "new-password" : "current-password"}
            required
            minLength={isSignup ? LIMITS.passwordMin : 1}
            value={form.password}
            onChange={set("password")}
            aria-label="Password"
          />

          {error && (
            <p role="alert" className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-[13px] text-red-200 ring-1 ring-red-400/20">
              {error}
            </p>
          )}

          <button
            disabled={busy || !hydrated}
            className="mt-2 h-12 rounded-full bg-white text-[15px] font-semibold text-black transition hover:bg-white/90 active:scale-[0.99] disabled:opacity-60"
          >
            {!hydrated ? "Loading…" : busy ? (isSignup ? "Creating account…" : "Logging in…") : isSignup ? "Create account" : "Log in"}
          </button>

          <p className="mt-auto pt-6 text-center text-[13px] text-white/50 lg:mt-3 lg:pt-3">
            {isSignup ? "Already have an account? " : "New here? "}
            <Link
              href={isSignup ? "/login" : "/signup"}
              onClick={(e) => {
                if (!inviteQuery()) return;
                e.preventDefault();
                router.push(`${isSignup ? "/login" : "/signup"}${inviteQuery()}`);
              }}
              className="font-medium text-[var(--accent)] hover:underline">
              {isSignup ? "Log in" : "Create an account"}
            </Link>
          </p>
        </form>
        )}
      </div>
    </main>
  );
}

/** "?add=username" when the visitor arrived through someone's invite link. */
function inviteQuery() {
  const add = new URLSearchParams(window.location.search).get("add");
  return add ? `?add=${encodeURIComponent(add)}` : "";
}
