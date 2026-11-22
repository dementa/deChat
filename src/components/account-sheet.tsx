"use client";

import { useEffect, useState } from "react";
import { CloseIcon } from "./icons";
import { PhoneVerify, type Account } from "./phone-verify";
import { maskPhone } from "@/lib/phone";

/** My private details: email and verified phone (never shown to anyone else). */
export function useAccount() {
  const [account, setAccount] = useState<Account | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/me", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { account: Account }) => setAccount(d.account))
      .catch(() => {});
    return () => ctrl.abort();
  }, []);
  return [account, setAccount] as const;
}

export function AccountSheet({
  account,
  onChange,
  onClose,
}: {
  account: Account | null;
  onChange: (a: Account) => void;
  onClose: () => void;
}) {
  const [email, setEmail] = useState<string | null>(null);
  const [addingPhone, setAddingPhone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const emailValue = email ?? account?.email ?? "";

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const saveEmail = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailValue }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error ?? "Couldn't save");
      onChange(d.account);
      setEmail(null);
      setMsg({ ok: true, text: "Email saved" });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't save" });
    } finally {
      setBusy(false);
    }
  };

  const removePhone = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/me/phone", { method: "DELETE" });
      const d = await res.json();
      onChange(d.account);
    } finally {
      setBusy(false);
    }
  };

  const field =
    "h-12 w-full rounded-full bg-[#0f0f10] px-5 text-[14px] text-white ring-1 ring-white/15 placeholder:text-white/35 focus:outline-none focus:ring-white/35";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-stretch sm:justify-end sm:p-0" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Phone and email"
        onClick={(e) => e.stopPropagation()}
        className="side-sheet no-scrollbar max-h-[92dvh] w-full overflow-y-auto rounded-t-[28px] bg-[#0d0d0f] px-5 pb-[max(env(safe-area-inset-bottom),24px)] pt-5 ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:max-w-md sm:rounded-[28px]"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Phone & email</h2>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.08]">
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-[12.5px] leading-relaxed text-white/55">
          Only you see these. People who already have your number can find you with it; deChat never lists or shows it.
        </p>

        <h3 className="mt-6 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Log in</h3>
        <div className="mt-2 flex items-center gap-3 rounded-2xl bg-white/[0.05] px-4 py-3 ring-1 ring-white/10">
          <span className="flex-1">
            <span className="block text-[15px] font-medium">Google</span>
            <span className={`block text-[12px] ${account?.google ? "text-[var(--accent)]" : "text-white/50"}`}>
              {!account ? "" : account.google ? "Connected ✓" : "Log in with one tap instead of a password"}
            </span>
          </span>
          {account && !account.google && (
            <a href="/api/auth/google?link=1" className="rounded-full bg-white px-4 py-2 text-[13px] font-semibold text-black">
              Connect
            </a>
          )}
        </div>

        <h3 className="mt-6 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Phone</h3>
        <div className="mt-2">
          {account?.phone && !addingPhone ? (
            <div className="flex items-center gap-3 rounded-2xl bg-white/[0.05] px-4 py-3 ring-1 ring-white/10">
              <span className="flex-1">
                <span className="block text-[15px] font-medium">{maskPhone(account.phone)}</span>
                <span className="block text-[12px] text-[var(--accent)]">Verified ✓</span>
              </span>
              <button onClick={() => setAddingPhone(true)} className="text-[12.5px] text-white/70 hover:text-white">
                Change
              </button>
              <button onClick={removePhone} disabled={busy} className="text-[12.5px] text-red-300 hover:text-red-200">
                Remove
              </button>
            </div>
          ) : (
            <PhoneVerify
              compact
              onVerified={(a) => {
                onChange(a);
                setAddingPhone(false);
                setMsg({ ok: true, text: "Phone verified" });
              }}
            />
          )}
        </div>

        <h3 className="mt-6 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Email</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveEmail();
          }}
          className="mt-2 flex gap-2"
        >
          <input
            className={field}
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            placeholder="you@example.com"
            aria-label="Email"
            value={emailValue}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button
            disabled={busy || email === null || email === (account?.email ?? "")}
            className="h-12 shrink-0 rounded-full bg-white px-5 text-[14px] font-semibold text-black disabled:opacity-40"
          >
            Save
          </button>
        </form>

        {msg && <p className={`mt-4 text-center text-[13px] ${msg.ok ? "text-[var(--accent-soft)]" : "text-red-300"}`}>{msg.text}</p>}
      </div>
    </div>
  );
}
