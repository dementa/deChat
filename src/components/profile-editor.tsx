"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "./avatar";
import { useChat } from "./chat-store";
import { CloseIcon } from "./icons";
import { useKeyboardOpen } from "./use-keyboard";
import { LIMITS } from "@/lib/types";

const OUT = 512; // saved photo size (px)
const MAX_ZOOM = 5;

/* ------------------------------------------------------------------ */
/* Cropper: drag to move, pinch / wheel / slider to zoom, round frame  */
/* ------------------------------------------------------------------ */

type View = { zoom: number; x: number; y: number };

export function PhotoCropper({ file, onCancel, onDone }: { file: File; onCancel: () => void; onDone: (jpeg: Blob) => Promise<void> }) {
  const [url, setUrl] = useState<string | null>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [size, setSize] = useState(300); // crop frame, px
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);

  useEffect(() => {
    const u = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      setImg(image);
      setUrl(u);
    };
    image.onerror = () => setError("Couldn't open that photo. Try another one (JPEG or PNG).");
    image.src = u;
    return () => URL.revokeObjectURL(u);
  }, [file]);

  useEffect(() => {
    const fit = () => setSize(Math.min(320, window.innerWidth - 48));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // Scale that makes the photo just cover the frame; zoom multiplies it.
  const cover = img ? size / Math.min(img.naturalWidth, img.naturalHeight) : 1;

  /** Keep the photo covering the whole frame (no empty edges). */
  const clamp = (v: View): View => {
    if (!img) return v;
    const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom));
    const s = cover * zoom;
    const mx = Math.max(0, (img.naturalWidth * s - size) / 2);
    const my = Math.max(0, (img.naturalHeight * s - size) / 2);
    return { zoom, x: Math.min(mx, Math.max(-mx, v.x)), y: Math.min(my, Math.max(-my, v.y)) };
  };
  const update = (fn: (v: View) => View) => setView((v) => clamp(fn(v)));

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const next = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, next);
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const ratio = Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.dist;
      const zoom = pinch.current.zoom * ratio;
      update((v) => ({ ...v, x: (v.x * zoom) / v.zoom, y: (v.y * zoom) / v.zoom, zoom }));
    } else {
      update((v) => ({ ...v, x: v.x + next.x - prev.x, y: v.y + next.y - prev.y }));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };
  const zoomTo = (zoom: number) => update((v) => ({ zoom, x: (v.x * zoom) / v.zoom, y: (v.y * zoom) / v.zoom }));

  const save = async () => {
    if (!img) return;
    setSaving(true);
    setError("");
    try {
      const s = cover * view.zoom;
      // The frame's top-left corner and size, in the photo's own pixels.
      const side = size / s;
      const sx = img.naturalWidth / 2 - view.x / s - side / 2;
      const sy = img.naturalHeight / 2 - view.y / s - side / 2;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = OUT;
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, OUT, OUT);
      ctx.drawImage(img, sx, sy, side, side, 0, 0, OUT, OUT);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
      if (!blob) throw new Error("Couldn't prepare the photo");
      await onDone(blob);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the photo");
      setSaving(false);
    }
  };

  const s = cover * view.zoom;
  return (
    <motion.div
      className="keep-dark fixed inset-0 z-[70] flex flex-col bg-black text-white"
      initial={{ opacity: 0, scale: 1.04 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.04 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
    >
      <header className="flex shrink-0 items-center justify-between px-4 pb-3 pt-[max(env(safe-area-inset-top),14px)]">
        <button onClick={onCancel} disabled={saving} className="h-9 rounded-full px-3 text-[14px] text-white/80 disabled:opacity-40">
          Cancel
        </button>
        <p className="text-[15px] font-semibold">Move and scale</p>
        <button
          onClick={save}
          disabled={!img || saving}
          className="h-9 rounded-full bg-white px-4 text-[14px] font-semibold text-black transition active:scale-95 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Done"}
        </button>
      </header>

      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6">
        <div
          className="relative touch-none select-none overflow-hidden rounded-[28px] bg-ui-field ring-1 ring-white/10"
          style={{ width: size, height: size, cursor: "grab" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={(e) => zoomTo(view.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))}
          onDoubleClick={() => zoomTo(view.zoom > 1.5 ? 1 : 2)}
        >
          {url && img && (
            // eslint-disable-next-line @next/next/no-img-element -- local preview being cropped
            <img
              src={url}
              alt=""
              draggable={false}
              className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
              style={{
                width: img.naturalWidth,
                height: img.naturalHeight,
                transform: `translate(calc(-50% + ${view.x}px), calc(-50% + ${view.y}px)) scale(${s})`,
              }}
            />
          )}
          {/* Round frame: everything outside the circle is dimmed. */}
          <div className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_9999px_rgba(0,0,0,0.6)] ring-2 ring-white/80" />
          {!img && !error && <p className="absolute inset-0 grid place-items-center text-sm text-white/50">Loading…</p>}
        </div>

        {error ? (
          <p className="max-w-xs text-center text-[13px] text-red-300">{error}</p>
        ) : (
          <div className="flex w-full max-w-[320px] items-center gap-3">
            <span className="text-[13px] text-white/50">−</span>
            <input
              type="range"
              min={1}
              max={MAX_ZOOM}
              step={0.01}
              value={view.zoom}
              onChange={(e) => zoomTo(Number(e.target.value))}
              disabled={!img}
              aria-label="Zoom"
              className="h-6 flex-1 accent-white"
            />
            <span className="text-[16px] text-white/50">+</span>
          </div>
        )}
        <p className="text-[12px] text-white/40">Drag to move · pinch or slide to zoom</p>
      </div>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ */
/* Edit profile sheet                                                  */
/* ------------------------------------------------------------------ */

export function EditProfile({ onClose }: { onClose: () => void }) {
  const { me, updateProfile, uploadAvatar, removeAvatar } = useChat();
  const keyboard = useKeyboardOpen();
  const [name, setName] = useState(me.name);
  const [username, setUsername] = useState(me.username);
  const [cropping, setCropping] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [photoMenu, setPhotoMenu] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !cropping && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, cropping]);

  const cleanName = name.replace(/\s+/g, " ").trim();
  const cleanUser = username.trim().replace(/^@/, "");
  const changed = cleanName !== me.name || cleanUser !== me.username;
  const userOk = LIMITS.username.test(cleanUser);
  const canSave = changed && !!cleanName && userOk && !busy;

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError("");
    try {
      await updateProfile({
        ...(cleanName !== me.name ? { name: cleanName } : {}),
        ...(cleanUser !== me.username ? { username: cleanUser } : {}),
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  const choosePhoto = () => {
    setPhotoMenu(false);
    picker.current?.click();
  };

  return (
    <>
      <motion.div
        className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-stretch sm:justify-end sm:p-0"
        onClick={onClose}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Edit profile"
          onClick={(e) => e.stopPropagation()}
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={{ type: "spring", stiffness: 420, damping: 38 }}
          // Drag down to dismiss.
          drag="y"
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.7 }}
          dragListener={!cropping}
          onDragEnd={(_, info) => (info.offset.y > 120 || info.velocity.y > 700) && onClose()}
          className={`side-sheet w-full max-w-md rounded-t-[28px] bg-ui-base text-white ring-1 ring-white/10 sm:rounded-[28px] ${
            keyboard ? "pb-3" : "pb-[max(env(safe-area-inset-bottom),20px)]"
          }`}
        >
          <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/20 sm:hidden" aria-hidden />
          <div className="flex items-center justify-between px-5 pb-2 pt-5">
            <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-white/10">
              <CloseIcon className="h-4 w-4" />
            </button>
            <h2 className="text-[16px] font-semibold">Edit profile</h2>
            <button
              onClick={save}
              disabled={!canSave}
              className="h-9 rounded-full bg-white px-4 text-[13.5px] font-semibold text-black transition active:scale-95 disabled:opacity-40"
            >
              {busy ? "Saving…" : "Save"}
            </button>
          </div>

          <div className="flex flex-col items-center px-5 pt-3">
            <button
              onClick={() => (me.avatar ? setPhotoMenu((m) => !m) : choosePhoto())}
              className="relative rounded-full transition active:scale-95"
              aria-label={me.avatar ? "Change or remove photo" : "Add a photo"}
            >
              <Avatar user={me} size={96} className="rounded-full ring-4 ring-white/15" />
              <span className="absolute -bottom-0.5 -right-0.5 grid h-8 w-8 place-items-center rounded-full bg-white text-black ring-4 ring-ui-base">
                <CameraIcon className="h-4 w-4" />
              </span>
            </button>
            <button onClick={() => (me.avatar ? setPhotoMenu((m) => !m) : choosePhoto())} className="mt-2.5 text-[13px] font-medium text-[var(--accent)]">
              {me.avatar ? "Change photo" : "Add a photo"}
            </button>
            {photoMenu && (
              <div className="mt-2 flex gap-2 animate-[pop-in_150ms_ease-out]">
                <button onClick={choosePhoto} className="h-9 rounded-full bg-white/10 px-4 text-[13px] font-medium">
                  Choose new photo
                </button>
                <button
                  onClick={async () => {
                    setPhotoMenu(false);
                    setBusy(true);
                    await removeAvatar().catch(() => setError("Couldn't remove the photo"));
                    setBusy(false);
                  }}
                  className="h-9 rounded-full bg-white/10 px-4 text-[13px] font-medium text-red-300"
                >
                  Remove
                </button>
              </div>
            )}
            <input
              ref={picker}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) setCropping(f);
              }}
            />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            className="space-y-3 px-5 pt-5"
          >
            <label className="block">
              <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={LIMITS.nameMax}
                autoComplete="name"
                className="mt-1 h-12 w-full rounded-2xl bg-white/[0.06] px-4 text-[15px] ring-1 ring-white/10 focus:outline-none focus:ring-white/30"
              />
              <span className="mt-1 block px-1 text-[11.5px] text-white/40">Emoji welcome 🦋</span>
            </label>
            <label className="block">
              <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Username</span>
              <span className="mt-1 flex h-12 items-center rounded-2xl bg-white/[0.06] px-4 ring-1 ring-white/10 focus-within:ring-white/30">
                <span className="text-[15px] text-white/40">@</span>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/\s/g, ""))}
                  maxLength={20}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-full min-w-0 flex-1 bg-transparent pl-0.5 text-[15px] focus:outline-none"
                />
              </span>
              <span className={`mt-1 block px-1 text-[11.5px] ${userOk ? "text-white/40" : "text-red-300"}`}>
                {userOk ? "Changing it updates your invite link too." : "3–20 letters, numbers, _ or ."}
              </span>
            </label>
            {error && <p className="px-1 text-[13px] text-red-300">{error}</p>}
            <button type="submit" hidden />
          </form>
        </motion.div>
      </motion.div>

      <AnimatePresence>
        {cropping && (
          <PhotoCropper
            key="crop"
          file={cropping}
          onCancel={() => setCropping(null)}
          onDone={async (jpeg) => {
            await uploadAvatar(jpeg);
            setCropping(null);
          }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

const CameraIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>
);
