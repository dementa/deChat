"use client";

import { Lock as LockIcon } from "lucide-react";
import { useState } from "react";
import { changePin, setupWithPin, unlockWithPin, useSecure } from "./secure";

const PIN_MIN = 6;
const PIN_MAX = 12;
const clean = (v: string) => v.replace(/\D/g, "").slice(0, PIN_MAX);

/**
 * Full-screen step that turns on end-to-end encryption:
 *  - never set up: choose a PIN (then twice to confirm)
 *  - set up, new device: enter the PIN to get the key back (or reset it if forgotten)
 */
export function SecureGate() {
  const status = useSecure((s) => s.status);
  if (status !== "setup" && status !== "locked") return null;
  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="End-to-end encryption"
        className="no-scrollbar max-h-[100dvh] w-full overflow-y-auto rounded-t-[28px] bg-ui-base px-6 pb-[max(env(safe-area-inset-bottom),24px)] pt-7 text-white ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:max-w-md sm:rounded-[28px]"
      >
        {status === "setup" ? <Setup /> : <Unlock />}
      </div>
    </div>
  );
}

function Lock() {
  return (
    <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[var(--accent)]/20 text-[30px] ring-1 ring-[var(--accent)]/40"><LockIcon className="h-7 w-7" /></div>
  );
}

function PinField({ value, onChange, label, autoFocus }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(clean(e.target.value))}
      inputMode="numeric"
      pattern="[0-9]*"
      type="password"
      autoComplete="off"
      autoFocus={autoFocus}
      aria-label={label}
      placeholder={label}
      className="h-14 w-full rounded-2xl bg-ui-field text-center text-[22px] tracking-[0.5em] ring-1 ring-white/15 placeholder:text-[14px] placeholder:tracking-normal placeholder:text-white/35 focus:outline-none focus:ring-white/40"
    />
  );
}

function Setup({ reset = false, onBack }: { reset?: boolean; onBack?: () => void }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [step, setStep] = useState<"intro" | "pin" | "confirm">(reset ? "pin" : "intro");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const finish = async () => {
    if (again !== pin) {
      setError("The PINs don't match. Try again.");
      setAgain("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await setupWithPin(pin, reset);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
    }
  };

  if (step === "intro") {
    return (
      <div className="flex flex-col gap-4 text-center">
        <Lock />
        <h2 className="text-[24px] font-semibold tracking-[-0.02em]">Your chats are getting locked</h2>
        <p className="text-[14px] leading-relaxed text-white/70">
          deChat now uses end-to-end encryption. Messages, photos, videos and voice notes are locked on your phone and only the people
          in the chat can open them. Not even deChat can read them.
        </p>
        <div className="rounded-2xl bg-white/[0.05] p-4 text-left text-[13px] leading-relaxed text-white/70 ring-1 ring-white/10">
          <p className="font-semibold text-white">Choose a PIN</p>
          <p className="mt-1">
            You&apos;ll need it when you log in on a new phone, to get your messages back. Pick one you&apos;ll remember: if it&apos;s
            forgotten, nobody can recover your old messages, not even deChat.
          </p>
        </div>
        <button onClick={() => setStep("pin")} className="h-12 rounded-full bg-white text-[15px] font-semibold text-black">
          Choose my PIN
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (step === "pin") {
          if (pin.length < PIN_MIN) return setError(`Use at least ${PIN_MIN} digits.`);
          if (/^(\d)\1+$/.test(pin) || "0123456789012".includes(pin) || "9876543210987".includes(pin))
            return setError("That PIN is too easy to guess. Try another.");
          setError("");
          setStep("confirm");
        } else void finish();
      }}
      className="flex flex-col gap-4 text-center"
    >
      <Lock />
      <h2 className="text-[22px] font-semibold tracking-[-0.02em]">
        {step === "pin" ? (reset ? "Choose a new PIN" : "Choose a PIN") : "Type it again"}
      </h2>
      <p className="text-[13.5px] text-white/60">
        {step === "pin" ? `${PIN_MIN} to ${PIN_MAX} digits. You'll need it on a new phone.` : "To make sure it's right."}
      </p>
      {step === "pin" ? (
        <PinField key="pin" value={pin} onChange={setPin} label="PIN" autoFocus />
      ) : (
        <PinField key="again" value={again} onChange={setAgain} label="Same PIN again" autoFocus />
      )}
      {error && <p className="text-[13px] text-red-300">{error}</p>}
      <button
        disabled={busy || (step === "pin" ? pin.length < PIN_MIN : again.length < PIN_MIN)}
        className="h-12 rounded-full bg-white text-[15px] font-semibold text-black disabled:opacity-40"
      >
        {busy ? "Locking your chats…" : step === "pin" ? "Next" : reset ? "Reset and continue" : "Turn on encryption"}
      </button>
      {(step === "confirm" || onBack) && (
        <button
          type="button"
          onClick={() => {
            setError("");
            if (step === "confirm") {
              setAgain("");
              setStep("pin");
            } else onBack?.();
          }}
          className="text-[13px] text-white/55"
        >
          Back
        </button>
      )}
    </form>
  );
}

function Unlock() {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [forgot, setForgot] = useState<"no" | "warn" | "reset">("no");

  if (forgot === "reset") return <Setup reset onBack={() => setForgot("warn")} />;
  if (forgot === "warn") {
    return (
      <div className="flex flex-col gap-4 text-center">
        <Lock />
        <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Forgot your PIN?</h2>
        <p className="text-[13.5px] leading-relaxed text-white/70">
          You can start over with a new PIN and keep chatting. But your old encrypted messages, photos and voice notes will stay locked
          for good, on every device. Nobody can open them without the old PIN, not even deChat.
        </p>
        <button onClick={() => setForgot("reset")} className="h-12 rounded-full bg-red-500/90 text-[15px] font-semibold text-white">
          Start over with a new PIN
        </button>
        <button onClick={() => setForgot("no")} className="h-11 text-[14px] text-white/70">
          I remember it, go back
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await unlockWithPin(pin);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Couldn't unlock");
          setPin("");
          setBusy(false);
        }
      }}
      className="flex flex-col gap-4 text-center"
    >
      <Lock />
      <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Enter your PIN</h2>
      <p className="text-[13.5px] leading-relaxed text-white/60">Your chats are end-to-end encrypted. Your PIN unlocks them on this device.</p>
      <PinField value={pin} onChange={setPin} label="PIN" autoFocus />
      {error && <p className="text-[13px] text-red-300">{error}</p>}
      <button disabled={busy || pin.length < PIN_MIN} className="h-12 rounded-full bg-white text-[15px] font-semibold text-black disabled:opacity-40">
        {busy ? "Unlocking…" : "Unlock"}
      </button>
      <button type="button" onClick={() => setForgot("warn")} className="text-[13px] text-white/55">
        Forgot your PIN?
      </button>
    </form>
  );
}

/** Me → Encryption: it's on, and change the PIN. */
export function EncryptionSheet({ onClose }: { onClose: () => void }) {
  const status = useSecure((s) => s.status);
  const [oldPin, setOld] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-stretch sm:justify-end" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Encryption"
        onClick={(e) => e.stopPropagation()}
        className="side-sheet no-scrollbar max-h-[92dvh] w-full overflow-y-auto rounded-t-[28px] bg-ui-base px-5 pb-[max(env(safe-area-inset-bottom),24px)] pt-6 text-white ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:max-w-md sm:rounded-[28px]"
      >
        <Lock />
        <h2 className="mt-3 text-center text-[21px] font-semibold tracking-[-0.02em]">End-to-end encryption</h2>
        <p className="mt-2 text-center text-[13px] leading-relaxed text-white/65">
          {status === "ready"
            ? "On. Your messages, photos, videos and voice notes are locked on your phone. Only the people in each chat can open them."
            : status === "off"
              ? "This browser can't do encryption. Update it, or use another one."
              : "Not unlocked on this device yet."}
        </p>
        <p className="mt-2 text-center text-[11.5px] text-white/45">Stickers and call logs aren&apos;t encrypted. A chat is encrypted once everyone in it has updated deChat.</p>

        {status === "ready" && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (pin !== again) return setMsg({ ok: false, text: "The new PINs don't match." });
              setBusy(true);
              setMsg(null);
              try {
                await changePin(oldPin, pin);
                setMsg({ ok: true, text: "PIN changed. Use the new one on your next phone." });
                setOld("");
                setPin("");
                setAgain("");
              } catch (err) {
                setMsg({ ok: false, text: err instanceof Error ? err.message : "Couldn't change it" });
              } finally {
                setBusy(false);
              }
            }}
            className="mt-6 flex flex-col gap-2.5 rounded-2xl bg-white/[0.05] p-4 ring-1 ring-white/10"
          >
            <p className="text-[13px] font-semibold">Change PIN</p>
            <PinField value={oldPin} onChange={setOld} label="Current PIN" />
            <PinField value={pin} onChange={setPin} label="New PIN" />
            <PinField value={again} onChange={setAgain} label="New PIN again" />
            <button
              disabled={busy || oldPin.length < PIN_MIN || pin.length < PIN_MIN || again.length < PIN_MIN}
              className="mt-1 h-11 rounded-full bg-white text-[14px] font-semibold text-black disabled:opacity-40"
            >
              {busy ? "Changing…" : "Change PIN"}
            </button>
          </form>
        )}
        {msg && <p className={`mt-3 text-center text-[13px] ${msg.ok ? "text-[var(--accent-soft)]" : "text-red-300"}`}>{msg.text}</p>}
        <button onClick={onClose} className="mt-4 h-11 w-full rounded-full bg-white/10 text-[14px] font-semibold">
          Done
        </button>
      </div>
    </div>
  );
}
