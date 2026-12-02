"use client";

import { Hand, Heart, PawPrint, Pizza, Smile, Sticker as StickerIcon, Trophy, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { api } from "./chat-store";
import { CloseIcon, PlusIcon } from "./icons";
import { LIMITS, type Sticker } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* My stickers and GIFs                                                 */
/* ------------------------------------------------------------------ */

type StickerState = {
  loaded: boolean;
  builtin: Sticker[];
  stickers: Sticker[];
  gifs: Sticker[];
  load: () => Promise<void>;
  /** Upload a new sticker or GIF; it lands first in my collection. */
  add: (blob: Blob, kind: "sticker" | "gif", width?: number, height?: number) => Promise<Sticker>;
  /** Keep one someone sent me. */
  save: (sticker: Sticker) => Promise<void>;
  forget: (sticker: Sticker) => Promise<void>;
};

export const useStickers = create<StickerState>((set, get) => ({
  loaded: false,
  builtin: [],
  stickers: [],
  gifs: [],
  load: async () => {
    const r = await api<{ builtin: Sticker[]; stickers: Sticker[]; gifs: Sticker[] }>("/api/stickers");
    set({ loaded: true, ...r });
  },
  add: async (blob, kind, width, height) => {
    const q = new URLSearchParams({ kind, ...(width ? { w: String(width) } : {}), ...(height ? { h: String(height) } : {}) });
    const res = await fetch(`/api/stickers?${q}`, { method: "POST", body: blob, headers: { "Content-Type": blob.type || "application/octet-stream" } });
    const data = (await res.json().catch(() => ({}))) as { sticker?: Sticker; error?: string };
    if (!res.ok || !data.sticker) throw new Error(data.error ?? "Couldn't add it");
    const s = data.sticker;
    set((st) => (kind === "gif" ? { gifs: [s, ...st.gifs] } : { stickers: [s, ...st.stickers] }));
    return s;
  },
  save: async (sticker) => {
    await api(`/api/stickers/${sticker.id}`, { method: "PUT" });
    set((st) =>
      sticker.kind === "gif"
        ? { gifs: [sticker, ...st.gifs.filter((g) => g.id !== sticker.id)] }
        : { stickers: [sticker, ...st.stickers.filter((g) => g.id !== sticker.id)] },
    );
  },
  forget: async (sticker) => {
    set((st) => ({ stickers: st.stickers.filter((x) => x.id !== sticker.id), gifs: st.gifs.filter((x) => x.id !== sticker.id) }));
    await api(`/api/stickers/${sticker.id}`, { method: "DELETE" }).catch(() => get().load());
  },
}));

export const isSaved = (s: StickerState, id: string) => s.stickers.some((x) => x.id === id) || s.gifs.some((x) => x.id === id);

/* ------------------------------------------------------------------ */
/* Emoji                                                               */
/* ------------------------------------------------------------------ */

/** The category tabs show Lucide icons (the emoji themselves stay as the content you pick). */
const EMOJI_TABS: { Icon: LucideIcon; label: string }[] = [
  { Icon: Smile, label: "Smileys" },
  { Icon: Hand, label: "People" },
  { Icon: Heart, label: "Hearts & symbols" },
  { Icon: PawPrint, label: "Animals & nature" },
  { Icon: Pizza, label: "Food & drink" },
  { Icon: Trophy, label: "Activities & objects" },
];

const EMOJI: [string, string][] = [
  ["😀", "😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 🥸 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 🥹 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖"],
  ["👋", "👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🫶 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 💪 🦵 👀 👅 👄 💋 🧠 🫂 💃 🕺 🙋 🙆 🙅 🤷 🤦 🙇 💁"],
  ["❤️", "❤️ 🧡 💛 💚 💙 💜 🤎 🖤 🤍 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ♥️ 💯 💢 💥 💫 💦 💨 🔥 ✨ ⭐ 🌟 ⚡ 🌈 ☀️ 🌙 ☁️ ❄️"],
  ["🦋", "🦋 🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🐤 🦄 🐝 🐞 🐢 🐍 🐙 🐠 🐬 🐳 🌸 🌹 🌺 🌻 🌷 🌱 🌴 🍀 🍁"],
  ["🍕", "🍏 🍎 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥥 🥑 🍅 🌶️ 🌽 🥕 🍞 🧀 🍳 🥞 🍔 🍟 🍕 🌭 🥪 🌮 🌯 🍝 🍜 🍲 🍛 🍣 🍱 🍚 🍩 🍪 🎂 🍰 🧁 🍫 🍬 🍭 🍿 ☕ 🍵 🧃 🥤 🍺 🍷 🥂 🍾"],
  ["⚽", "⚽ 🏀 🏈 ⚾ 🎾 🏐 🏓 🥊 🎮 🕹️ 🎲 🎯 🎳 🎸 🎹 🎤 🎧 🎬 🎨 🏆 🥇 🎉 🎊 🎁 🎈 🎀 📱 💻 📷 🎥 📞 ⏰ 💡 💰 💸 📚 ✏️ 📌 🔑 🚗 ✈️ 🚀 🏠 🌍 ✅ ❌ ❓ ❗ 💤 🆗 🆒"],
];

/* ------------------------------------------------------------------ */
/* The picker                                                          */
/* ------------------------------------------------------------------ */

type Tab = "emoji" | "stickers" | "gifs";

export function StickerPicker({
  onEmoji,
  onSend,
  onClose,
}: {
  onEmoji: (emoji: string) => void;
  onSend: (sticker: Sticker) => void;
  onClose: () => void;
}) {
  const { loaded, builtin, stickers, gifs, load, add, forget } = useStickers();
  const [tab, setTab] = useState<Tab>(() => {
    try {
      return (localStorage.getItem("dechat-picker-tab") as Tab) || "emoji";
    } catch {
      return "emoji";
    }
  });
  const [cat, setCat] = useState(0);
  const [editing, setEditing] = useState(false);
  const [making, setMaking] = useState<File | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const photo = useRef<HTMLInputElement>(null);
  const gifInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!loaded) load().catch(() => setError("Couldn't load your stickers"));
  }, [loaded, load]);
  /** Switch tab (remembered for next time). */
  const openTab = (t: Tab) => {
    setTab(t);
    setEditing(false);
    try {
      localStorage.setItem("dechat-picker-tab", t);
    } catch {}
  };

  const addGif = async (file: File) => {
    setError("");
    if (file.size > LIMITS.gifMax) return setError(`GIFs can be up to ${LIMITS.gifMax / 1024 / 1024} MB`);
    setBusy(true);
    try {
      const { width, height } = await imageSize(file);
      await add(file, "gif", width, height);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add that GIF");
    } finally {
      setBusy(false);
    }
  };

  const tile = "relative grid aspect-square place-items-center rounded-2xl transition hover:bg-white/[0.06] active:scale-95";
  const remove = (s: Sticker) =>
    editing && (
      <span
        role="button"
        aria-label="Remove"
        onClick={(e) => {
          e.stopPropagation();
          void forget(s);
        }}
        className="absolute -right-1 -top-1 grid h-6 w-6 place-items-center rounded-full bg-red-500 text-white ring-2 ring-ui-field"
      >
        <CloseIcon className="h-3 w-3" />
      </span>
    );

  return (
    <>
      <div className="mx-auto mb-2.5 flex h-[min(46dvh,330px)] max-w-3xl flex-col overflow-hidden rounded-[22px] bg-ui-field ring-1 ring-white/15 animate-[sheet-up_200ms_ease-out]">
        {/* Tabs */}
        <div className="flex shrink-0 items-center gap-1 border-b border-white/[0.07] px-2 py-1.5">
          {(
            [
              ["emoji", "Emoji"],
              ["stickers", "Stickers"],
              ["gifs", "GIF"],
            ] as [Tab, string][]
          ).map(([t, label]) => (
            <button
              key={t}
              type="button"
              onClick={() => openTab(t)}
              className={`h-8 rounded-full px-3 text-[13px] font-semibold transition ${tab === t ? "bg-white text-black" : "text-white/65 hover:bg-white/[0.08]"}`}
            >
              {t === "emoji" ? <Smile className="mr-1 inline h-4 w-4 -translate-y-px" /> : t === "stickers" ? <StickerIcon className="mr-1 inline h-4 w-4 -translate-y-px" /> : null}
              {label}
            </button>
          ))}
          <span className="flex-1" />
          {tab !== "emoji" && (tab === "stickers" ? stickers.length : gifs.length) > 0 && (
            <button type="button" onClick={() => setEditing(!editing)} className="h-8 rounded-full px-3 text-[12.5px] font-medium text-white/65 hover:bg-white/[0.08]">
              {editing ? "Done" : "Edit"}
            </button>
          )}
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/[0.08]">
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        {error && <p className="shrink-0 px-4 pt-2 text-[12px] text-red-300">{error}</p>}

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {tab === "emoji" && (
            <>
              <div className="no-scrollbar sticky top-0 z-10 -mx-2 -mt-2 mb-1 flex gap-1 overflow-x-auto bg-ui-field px-2 py-1.5">
                {EMOJI.map(([icon], i) => (
                  <button
                    key={icon}
                    type="button"
                    onClick={() => setCat(i)}
                    aria-label={EMOJI_TABS[i]?.label ?? icon}
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${cat === i ? "bg-white/[0.12] text-white" : "text-white/55 hover:text-white"}`}
                  >
                    {EMOJI_TABS[i] ? (() => {
                      const T = EMOJI_TABS[i].Icon;
                      return <T className="h-5 w-5" />;
                    })() : icon}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(42px,1fr))]">
                {EMOJI[cat][1].split(" ").map((e) => (
                  <button
                    key={e}
                    type="button"
                    onClick={() => onEmoji(e)}
                    className="grid h-11 place-items-center rounded-xl text-[26px] transition hover:bg-white/[0.08] active:scale-90"
                  >
                    {e}
                  </button>
                ))}
              </div>
            </>
          )}

          {tab === "stickers" && (
            <>
              <h3 className="px-1.5 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">My stickers</h3>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                <button type="button" onClick={() => setMaking("new")} className={`${tile} border border-dashed border-white/25 text-white/75`}>
                  <span className="flex flex-col items-center gap-1 text-[11px] font-medium">
                    <PlusIcon className="h-5 w-5" /> Create
                  </span>
                </button>
                {stickers.map((s) => (
                  <button key={s.id} type="button" onClick={() => (editing ? null : onSend(s))} className={tile} aria-label="Send sticker">
                    {/* eslint-disable-next-line @next/next/no-img-element -- small authed image */}
                    <img src={s.url} alt="" className={`h-[86%] w-[86%] object-contain ${editing ? "animate-pulse" : ""}`} draggable={false} />
                    {remove(s)}
                  </button>
                ))}
              </div>
              <h3 className="px-1.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Dee pack</h3>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                {builtin.map((s) => (
                  <button key={s.id} type="button" onClick={() => onSend(s)} className={tile} aria-label="Send sticker">
                    {/* eslint-disable-next-line @next/next/no-img-element -- static svg */}
                    <img src={s.url} alt="" className="h-[86%] w-[86%] object-contain" draggable={false} />
                  </button>
                ))}
              </div>
            </>
          )}

          {tab === "gifs" && (
            <div className="columns-3 gap-1.5 sm:columns-4">
              <button
                type="button"
                onClick={() => gifInput.current?.click()}
                disabled={busy}
                className="mb-1.5 grid aspect-square w-full place-items-center rounded-2xl border border-dashed border-white/25 text-white/75 transition hover:bg-white/[0.06] disabled:opacity-50"
              >
                <span className="flex flex-col items-center gap-1 text-[11px] font-medium">
                  <PlusIcon className="h-5 w-5" /> {busy ? "Adding…" : "Add GIF"}
                </span>
              </button>
              {gifs.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => (editing ? null : onSend(g))}
                  className="relative mb-1.5 block w-full overflow-hidden rounded-2xl bg-white/[0.04] transition active:scale-95"
                  aria-label="Send GIF"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- animated gif */}
                  <img src={g.url} alt="" className="block w-full" draggable={false} />
                  {remove(g)}
                </button>
              ))}
              {gifs.length === 0 && (
                <p className="mb-1.5 break-inside-avoid px-1 text-[11.5px] leading-snug text-white/45">
                  Add GIFs from your phone. They stay here so you can send them again.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <input
        ref={photo}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) setMaking(f);
        }}
      />
      <input
        ref={gifInput}
        type="file"
        accept="image/gif,image/webp"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void addGif(f);
        }}
      />

      <AnimatePresence>
        {making && (
          <StickerMaker
            key="maker"
            file={making === "new" ? null : making}
            onPick={() => photo.current?.click()}
            onClose={() => setMaking(null)}
            onDone={async (blob) => {
              const s = await add(blob, "sticker", 512, 512);
              setMaking(null);
              openTab("stickers");
              return s;
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function imageSize(file: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That isn't an image we can read"));
    };
    img.src = url;
  });
}

/* ------------------------------------------------------------------ */
/* Sticker maker: photo → crop → shape → caption → 512px sticker        */
/* ------------------------------------------------------------------ */

type Shape = "round" | "circle" | "square";
const OUT = 512;

function StickerMaker({
  file,
  onPick,
  onClose,
  onDone,
}: {
  file: File | null;
  onPick: () => void;
  onClose: () => void;
  onDone: (blob: Blob) => Promise<Sticker>;
}) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [shape, setShape] = useState<Shape>("round");
  const [caption, setCaption] = useState("");
  const [where, setWhere] = useState<"top" | "bottom">("bottom");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preview = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  // Load the chosen photo.
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => {
      setImg(i);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
    };
    i.onerror = () => setError("That isn't an image we can read");
    i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Draw the sticker (the same function makes the final 512px image).
  useEffect(() => {
    const c = preview.current;
    if (!c) return;
    c.width = OUT;
    c.height = OUT;
    draw(c.getContext("2d")!, img, zoom, offset, shape, caption, where);
  }, [img, zoom, offset, shape, caption, where]);

  const save = async () => {
    if (!img) return;
    setBusy(true);
    setError("");
    try {
      const c = document.createElement("canvas");
      c.width = OUT;
      c.height = OUT;
      draw(c.getContext("2d")!, img, zoom, offset, shape, caption, where);
      const blob = await toBlob(c);
      await onDone(blob);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the sticker");
      setBusy(false);
    }
  };

  const seg = (on: boolean) => `h-8 rounded-full px-3 text-[12.5px] font-semibold transition ${on ? "bg-white text-black" : "bg-white/10 text-white/75"}`;

  return (
    <motion.div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-stretch sm:justify-end sm:p-0"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-label="Create a sticker"
        onClick={(e) => e.stopPropagation()}
        initial={{ y: 40 }}
        animate={{ y: 0 }}
        exit={{ y: 40 }}
        className="side-sheet max-h-[100dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] bg-ui-base p-5 pb-[max(env(safe-area-inset-bottom),20px)] text-white ring-1 ring-white/10 sm:rounded-[28px]"
      >
        <div className="flex items-center justify-between">
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-white/10">
            <CloseIcon className="h-4 w-4" />
          </button>
          <h2 className="text-[16px] font-semibold">Create a sticker</h2>
          <button
            type="button"
            onClick={save}
            disabled={!img || busy}
            className="h-9 rounded-full bg-white px-4 text-[13.5px] font-semibold text-black transition active:scale-95 disabled:opacity-40"
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>

        <div className="mt-4 grid place-items-center">
          <div
            className="relative aspect-square w-full max-w-[300px] touch-none overflow-hidden rounded-[20px]"
            style={{ background: "repeating-conic-gradient(#2a2a2e 0 25%, #1c1c1f 0 50%) 0 0 / 20px 20px" }}
            onPointerDown={(e) => {
              if (!img) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              const scale = OUT / e.currentTarget.clientWidth;
              setOffset({ x: d.ox + (e.clientX - d.x) * scale, y: d.oy + (e.clientY - d.y) * scale });
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            <canvas ref={preview} className="h-full w-full" />
            {!img && (
              <button type="button" onClick={onPick} className="absolute inset-0 grid place-items-center">
                <span className="flex flex-col items-center gap-2 text-[13.5px] font-semibold">
                  <span className="grid h-14 w-14 place-items-center rounded-full bg-white text-black">
                    <PlusIcon className="h-6 w-6" />
                  </span>
                  Choose a photo
                </span>
              </button>
            )}
          </div>
          {img && <p className="mt-2 text-[11.5px] text-white/45">Drag to move · slider to zoom</p>}
        </div>

        {img && (
          <div className="mt-4 space-y-3">
            <input
              type="range"
              min={1}
              max={4}
              step={0.01}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              aria-label="Zoom"
              className="w-full accent-white"
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-14 text-[12px] text-white/50">Shape</span>
              {(["round", "circle", "square"] as Shape[]).map((s) => (
                <button key={s} type="button" onClick={() => setShape(s)} className={seg(shape === s)}>
                  {s === "round" ? "Rounded" : s === "circle" ? "Circle" : "Square"}
                </button>
              ))}
            </div>
            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value.slice(0, 24))}
              placeholder="Add a caption (optional)"
              className="h-11 w-full rounded-2xl bg-white/[0.06] px-4 text-[15px] ring-1 ring-white/10 focus:outline-none focus:ring-white/30"
            />
            {caption && (
              <div className="flex items-center gap-2">
                <span className="w-14 text-[12px] text-white/50">Caption</span>
                <button type="button" onClick={() => setWhere("top")} className={seg(where === "top")}>
                  Top
                </button>
                <button type="button" onClick={() => setWhere("bottom")} className={seg(where === "bottom")}>
                  Bottom
                </button>
              </div>
            )}
            <button type="button" onClick={onPick} className="text-[13px] font-medium text-[var(--accent)]">
              Choose a different photo
            </button>
          </div>
        )}
        {error && <p className="mt-3 text-center text-[13px] text-red-300">{error}</p>}
      </motion.div>
    </motion.div>
  );
}

/** Paint the sticker: the photo cropped to a shape with a white border, and an outlined caption. */
function draw(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  zoom: number,
  offset: { x: number; y: number },
  shape: Shape,
  caption: string,
  where: "top" | "bottom",
) {
  ctx.clearRect(0, 0, OUT, OUT);
  if (!img) return;
  const pad = 22;
  const box = OUT - pad * 2;
  const path = new Path2D();
  if (shape === "circle") path.arc(OUT / 2, OUT / 2, box / 2, 0, Math.PI * 2);
  else path.roundRect(pad, pad, box, box, shape === "round" ? 80 : 10);

  // White sticker border.
  ctx.save();
  ctx.lineWidth = 26;
  ctx.strokeStyle = "#fff";
  ctx.lineJoin = "round";
  ctx.shadowColor = "rgba(0,0,0,0.25)";
  ctx.shadowBlur = 12;
  ctx.stroke(path);
  ctx.restore();

  // The photo, covering the shape, moved and zoomed.
  ctx.save();
  ctx.clip(path);
  const cover = Math.max(box / img.naturalWidth, box / img.naturalHeight) * zoom;
  const w = img.naturalWidth * cover;
  const h = img.naturalHeight * cover;
  ctx.drawImage(img, OUT / 2 - w / 2 + offset.x, OUT / 2 - h / 2 + offset.y, w, h);
  ctx.restore();

  if (caption.trim()) {
    const text = caption.trim();
    let size = 72;
    ctx.font = `900 ${size}px Inter, Arial Black, system-ui, sans-serif`;
    while (ctx.measureText(text).width > OUT - 60 && size > 28) {
      size -= 4;
      ctx.font = `900 ${size}px Inter, Arial Black, system-ui, sans-serif`;
    }
    const y = where === "top" ? pad + size * 0.95 : OUT - pad - size * 0.3;
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.lineWidth = size * 0.22;
    ctx.strokeStyle = "#111";
    ctx.strokeText(text, OUT / 2, y);
    ctx.fillStyle = "#fff";
    ctx.fillText(text, OUT / 2, y);
  }
}

/** WebP where the browser can make it (smaller, keeps transparency), PNG otherwise. */
function toBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    c.toBlob(
      (webp) => {
        if (webp && webp.type === "image/webp" && webp.size <= LIMITS.stickerMax) return resolve(webp);
        c.toBlob((png) => (png ? resolve(png) : reject(new Error("Couldn't make the sticker"))), "image/png");
      },
      "image/webp",
      0.9,
    );
  });
}
