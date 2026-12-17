"use client";

import { useState, useSyncExternalStore } from "react";
import { COUNTRIES, guessCountry } from "@/lib/phone";
import { LIMITS } from "@/lib/types";

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? "Something went wrong");
  return data as T;
}

/**
 * Forgot your password: pick the country, enter the phone on your account, get a texted code
 * (valid 24 hours), then set a new password. Your messages are unaffected — the password only
 * signs you in; the encryption key stays locked with your PIN.
 */
export function ForgotPassword({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const guessed = useSyncExternalStore(
    () => () => {},
    guessCountry,
    () => "254",
  );
  const [country, setCountry] = useState<string | null>(null);
  const cc = country ?? guessed;
  const [number, setNumber] = useState("");
  const [step, setStep] = useState<"phone" | "reset">("phone");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const field =
    "h-12 w-full rounded-full bg-ui-field px-5 text-[14px] text-white ring-1 ring-white/15 placeholder:text-white/35 focus:outline-none focus:ring-white/35";

  const send = async () => {
    setError("");
    setBusy(true);
    try {
      await post("/api/auth/forgot", { phone: number, country: cc });
      setStep("reset");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send the code");
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setError("");
    setBusy(true);
    try {
      await post("/api/auth/reset", { phone: number, country: cc, code, password });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reset your password");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-3 px-6 pb-[max(env(safe-area-inset-bottom),28px)] pt-7">
      <div className="px-1">
        <p className="text-[17px] font-semibold">Reset your password</p>
        <p className="mt-1 text-[13px] leading-relaxed text-white/60">
          {step === "phone"
            ? "Enter the phone number on your account and we'll text you a code. Your chats and messages stay safe."
            : "Enter the 6-digit code we texted you, then pick a new password."}
        </p>
      </div>

      {step === "phone" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          className="flex flex-col gap-3"
        >
          <div className="flex gap-2">
            <select
              value={cc}
              onChange={(e) => setCountry(e.target.value)}
              aria-label="Country"
              className="h-12 w-[104px] shrink-0 appearance-none rounded-full bg-ui-field px-4 text-[14px] text-white ring-1 ring-white/15 focus:outline-none focus:ring-white/35"
            >
              {COUNTRIES.map((c) => (
                <option key={c.code + c.name} value={c.code}>
                  +{c.code} {c.name}
                </option>
              ))}
            </select>
            <input
              className={field}
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              placeholder="Phone number"
              aria-label="Phone number"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              required
            />
          </div>
          <button
            disabled={busy || number.replace(/\D/g, "").length < 6}
            className="h-12 rounded-full bg-white text-[15px] font-semibold text-black transition active:scale-[0.99] disabled:opacity-50"
          >
            {busy ? "Sending…" : "Text me a code"}
          </button>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void reset();
          }}
          className="flex flex-col gap-3"
        >
          <input
            className={`${field} text-center text-[22px] tracking-[0.5em]`}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="••••••"
            aria-label="6-digit code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            autoFocus
          />
          <input
            className={field}
            type="password"
            placeholder={`New password (min ${LIMITS.passwordMin} characters)`}
            autoComplete="new-password"
            minLength={LIMITS.passwordMin}
            maxLength={LIMITS.passwordMax}
            aria-label="New password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button
            disabled={busy || code.length !== 6 || password.length < LIMITS.passwordMin}
            className="h-12 rounded-full bg-white text-[15px] font-semibold text-black transition active:scale-[0.99] disabled:opacity-50"
          >
            {busy ? "Resetting…" : "Set new password"}
          </button>
          <button
            type="button"
            onClick={() => {
              setStep("phone");
              setCode("");
              setError("");
            }}
            className="text-[12.5px] text-white/55 underline-offset-2 hover:underline"
          >
            Use a different number
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-[13px] text-red-200 ring-1 ring-red-400/20">
          {error}
        </p>
      )}

      <button onClick={onBack} className="mt-auto pt-4 text-[13px] text-white/55 underline-offset-2 hover:underline lg:mt-2">
        Back to log in
      </button>
    </div>
  );
}
