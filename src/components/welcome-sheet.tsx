"use client";

import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAccount } from "./account-sheet";
import { useInstallHold } from "./install-prompt";
import { useChatStore } from "./chat-store";
import { PhoneVerify } from "./phone-verify";
import { LIMITS } from "@/lib/types";

const NOTICES: Record<string, { ok: boolean; text: string }> = {
  google_linked: { ok: true, text: "Google connected. Use “Continue with Google” to log in from now on." },
  google_taken: { ok: false, text: "That Google account is already used by another deChat account." },
  google_failed: { ok: false, text: "Couldn't connect Google. Please try again." },
  google_expired: { ok: false, text: "That took too long. Please try again." },
  google_cancelled: { ok: false, text: "Google connection cancelled." },
};

/** When "Attach Gmail" was last skipped on this device; it comes back 2 days later. */
const SKIP_KEY = "dechat.gmailSkippedAt";
const SKIP_FOR_MS = 2 * 86_400_000;

function skippedRecently() {
  try {
    return Date.now() - Number(localStorage.getItem(SKIP_KEY) ?? 0) < SKIP_FOR_MS;
  } catch {
    return false;
  }
}

type Step = "name" | "claim" | "phone";

/**
 * - After the first "Continue with Google" (/?welcome=1): pick a username, or merge into
 *   an older deChat account, then add a phone.
 * - Older password accounts without Google: a step to attach a Gmail account (skip = back in 2 days).
 * - The result of connecting Google (/?account=…).
 */
export function WelcomeSheet() {
  const { me, updateProfile } = useChatStore(useShallow((s) => ({ me: s.me, updateProfile: s.updateProfile })));
  const [account] = useAccount();
  const [welcome, setWelcome] = useState(false);
  const [checkedUrl, setCheckedUrl] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [old, setOld] = useState({ username: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step>("name");

  useEffect(() => {
    const url = new URL(window.location.href);
    const w = url.searchParams.get("welcome");
    const a = url.searchParams.get("account");
    if (w || a) {
      url.searchParams.delete("welcome");
      url.searchParams.delete("account");
      window.history.replaceState(null, "", url.pathname + url.search);
    }
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of the URL after mount */
    if (w) setWelcome(true);
    if (a && NOTICES[a]) {
      setNotice(NOTICES[a]);
      setTimeout(() => setNotice(null), 5000);
    }
    setCheckedUrl(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  const mustLink = checkedUrl && !welcome && !skipped && !!account && !account.google && !!me.id && !skippedRecently();

  // The install banner waits until these sheets are done (attach Gmail before installing:
  // the installed app often can't see the phone's Google sign-in).
  const holding = mustLink || (welcome && !!me.id);
  useEffect(() => {
    useInstallHold.setState({ held: holding });
  }, [holding]);

  const value = username ?? me.username;
  const clean = value.trim().replace(/^@/, "");
  const ok = LIMITS.username.test(clean);

  const saveName = async () => {
    setError("");
    if (clean === me.username) return setStep("phone");
    setBusy(true);
    try {
      await updateProfile({ username: clean });
      setStep("phone");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  const claim = async () => {
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(old),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Something went wrong");
      window.location.replace("/?account=google_linked"); // reload as the old account
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
    }
  };

  const field =
    "h-12 w-full rounded-full bg-[#0f0f10] px-5 text-[14px] text-white ring-1 ring-white/15 placeholder:text-white/35 focus:outline-none focus:ring-white/35";

  const sheet = (label: string, children: React.ReactNode) => (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-stretch sm:justify-end sm:p-0">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="side-sheet no-scrollbar max-h-[92dvh] w-full overflow-y-auto rounded-t-[28px] bg-[#0d0d0f] px-5 pb-[max(env(safe-area-inset-bottom),24px)] pt-6 text-white ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:max-w-md sm:rounded-[28px]"
      >
        {children}
      </div>
    </div>
  );

  return (
    <>
      {notice && (
        <div
          role="status"
          className={`fixed left-1/2 top-[max(env(safe-area-inset-top),16px)] z-[95] w-[min(92vw,420px)] -translate-x-1/2 rounded-2xl px-4 py-3 text-center text-[13px] ring-1 backdrop-blur-md ${
            notice.ok ? "bg-black/80 text-white ring-white/15" : "bg-red-950/90 text-red-100 ring-red-400/25"
          }`}
        >
          {notice.text}
        </div>
      )}

      {mustLink &&
        sheet(
          "Attach your Gmail account",
          <div className="flex flex-col gap-3">
            <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Attach your Gmail account</h2>
            <p className="text-[13.5px] leading-relaxed text-white/65">
              Hi {me.name.split(" ")[0]}, deChat now logs in with Google. Attach your Gmail account to keep using your chats.
              It takes a few seconds and you&apos;ll never need a password again.
            </p>
            <a
              href="/api/auth/google?link=1"
              className="mt-2 flex h-12 items-center justify-center gap-3 rounded-full bg-white text-[15px] font-semibold text-black"
            >
              Attach Gmail account
            </a>
            <button
              onClick={() => {
                try {
                  localStorage.setItem(SKIP_KEY, String(Date.now()));
                } catch {}
                setSkipped(true);
              }}
              className="pt-1 text-[13px] text-white/55 hover:underline"
            >
              Skip for now
            </button>
          </div>,
        )}

      {welcome &&
        me.id &&
        sheet(
          "Welcome to deChat",
          <>
            <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Welcome, {me.name.split(" ")[0]} 👋</h2>
            {step === "name" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveName();
                }}
                className="mt-1 flex flex-col gap-3"
              >
                <p className="text-[13px] leading-relaxed text-white/60">
                  Pick your username. Friends find you by your exact @username, so make it easy to share.
                </p>
                <label className="flex h-12 items-center rounded-full bg-[#0f0f10] px-5 ring-1 ring-white/15 focus-within:ring-white/35">
                  <span className="text-white/40">@</span>
                  <input
                    value={value}
                    onChange={(e) => setUsername(e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={21}
                    aria-label="Username"
                    className="w-full bg-transparent text-[14px] focus:outline-none"
                  />
                </label>
                {!ok && <p className="px-1 text-[12px] text-white/50">3–20 letters, numbers, _ or .</p>}
                {error && <p className="px-1 text-[13px] text-red-300">{error}</p>}
                <button disabled={!ok || busy} className="mt-1 h-12 rounded-full bg-white text-[15px] font-semibold text-black disabled:opacity-50">
                  {busy ? "Saving…" : "Continue"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setStep("claim");
                  }}
                  className="mt-2 rounded-2xl bg-white/[0.05] px-4 py-3 text-left ring-1 ring-white/10"
                >
                  <span className="block text-[14px] font-medium">I already had a deChat account</span>
                  <span className="block text-[12px] text-white/50">Log in to it once to bring your chats here</span>
                </button>
              </form>
            )}
            {step === "claim" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void claim();
                }}
                className="mt-1 flex flex-col gap-3"
              >
                <p className="text-[13px] leading-relaxed text-white/60">
                  Enter your old username and password. Your Google login moves to that account, with all its chats.
                </p>
                <input
                  className={field}
                  placeholder="Old username"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  value={old.username}
                  onChange={(e) => setOld((o) => ({ ...o, username: e.target.value }))}
                  aria-label="Old username"
                />
                <input
                  className={field}
                  type="password"
                  placeholder="Old password"
                  autoComplete="current-password"
                  required
                  value={old.password}
                  onChange={(e) => setOld((o) => ({ ...o, password: e.target.value }))}
                  aria-label="Old password"
                />
                {error && <p className="px-1 text-[13px] text-red-300">{error}</p>}
                <button disabled={busy} className="mt-1 h-12 rounded-full bg-white text-[15px] font-semibold text-black disabled:opacity-50">
                  {busy ? "Moving…" : "Use my old account"}
                </button>
                <button type="button" onClick={() => setStep("name")} className="pt-1 text-[13px] text-white/55 hover:underline">
                  Back
                </button>
              </form>
            )}
            {step === "phone" && (
              <div className="mt-1 flex flex-col gap-3">
                <p className="text-[13px] leading-relaxed text-white/60">
                  Add your phone number so people who already have it can find you. deChat never shows it to anyone.
                </p>
                <PhoneVerify onVerified={() => setWelcome(false)} />
                <button onClick={() => setWelcome(false)} className="pt-2 text-[13px] text-white/55 hover:underline">
                  Skip for now
                </button>
              </div>
            )}
          </>,
        )}
    </>
  );
}
