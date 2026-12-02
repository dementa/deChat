"use client";

import { useState, useSyncExternalStore } from "react";
import { COUNTRIES, guessCountry, maskPhone } from "@/lib/phone";

export type Account = { email: string | null; phone: string | null; google?: boolean; password?: boolean };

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

const until = (ms: number) =>
  new Date(ms).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

/**
 * Add a phone number: pick the country, enter the number, get ONE text with a code
 * (valid 24 hours), type it in. Asking again within 24 hours sends nothing new.
 */
export function PhoneVerify({ onVerified, compact = false }: { onVerified: (account: Account) => void; compact?: boolean }) {
  const guessed = useSyncExternalStore(
    () => () => {},
    guessCountry,
    () => "254",
  );
  const [country, setCountry] = useState<string | null>(null);
  const cc = country ?? guessed;
  const [number, setNumber] = useState("");
  const [sentTo, setSentTo] = useState<{ phone: string; expiresAt: number; fresh: boolean } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const field =
    "h-12 w-full rounded-full bg-ui-field px-5 text-[14px] text-white ring-1 ring-white/15 placeholder:text-white/35 focus:outline-none focus:ring-white/35";

  const send = async () => {
    setError("");
    setBusy(true);
    try {
      const r = await post<{ phone: string; sent: boolean; expiresAt: number; verified?: boolean; account: Account }>("/api/me/phone", {
        phone: number,
        country: cc,
      });
      if (r.verified) return onVerified(r.account);
      setSentTo({ phone: r.phone, expiresAt: r.expiresAt, fresh: r.sent });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send the code");
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!sentTo) return;
    setError("");
    setBusy(true);
    try {
      const r = await post<{ account: Account }>("/api/me/phone/verify", { phone: sentTo.phone, code });
      onVerified(r.account);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't check the code");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`flex flex-col ${compact ? "gap-2.5" : "gap-3"}`}>
      {!sentTo ? (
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
          <p className="px-2 text-[12px] leading-relaxed text-white/50">
            We text you a code once. It works for 24 hours, so keep the message. Only people who already know your number can find you
            with it; it&apos;s never shown to anyone.
          </p>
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
            void verify();
          }}
          className="flex flex-col gap-3"
        >
          <p className="px-2 text-[13px] leading-relaxed text-white/75">
            {sentTo.fresh ? "We texted a 6-digit code to " : "A code was already texted to "}
            <span className="font-semibold text-white">{maskPhone(sentTo.phone)}</span>
            {sentTo.fresh ? "." : " earlier. Use that one; "}
            {sentTo.fresh ? " " : ""}It works until {until(sentTo.expiresAt)}.
          </p>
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
          <button
            disabled={busy || code.length !== 6}
            className="h-12 rounded-full bg-white text-[15px] font-semibold text-black transition active:scale-[0.99] disabled:opacity-50"
          >
            {busy ? "Checking…" : "Verify"}
          </button>
          <button
            type="button"
            onClick={() => {
              setSentTo(null);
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
    </div>
  );
}
