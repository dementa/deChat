"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clock } from "@/lib/format";

/**
 * A thin, smooth timeline for deChat's video players: drawn every frame straight onto
 * the DOM (no React re-render per frame), running on between clock updates so it
 * glides instead of ticking. The knob grows while you drag; the fill shows what's
 * buffered. `label` (optional) gets "24:14 / 1:45:12" written into it as it plays.
 */
export function VideoBar({
  time,
  length,
  playing,
  buffered = 0,
  disabled = false,
  label,
  onScrub,
  onCommit,
}: {
  time: number;
  length: number;
  playing: boolean;
  buffered?: number;
  disabled?: boolean;
  label?: React.RefObject<HTMLElement | null>;
  onScrub?: (seconds: number) => void;
  onCommit: (seconds: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const [held, setHeld] = useState(false);

  const base = useRef({ t: time, at: 0, playing, length });
  useLayoutEffect(() => {
    base.current = { t: time, at: performance.now(), playing, length };
  }, [time, playing, length]);

  useEffect(() => {
    let raf = 0;
    let lastSec = -1;
    const draw = (ts: number) => {
      const b = base.current;
      const t =
        drag.current ?? (b.playing && b.length ? Math.min(b.t + Math.min(1.2, (ts - b.at) / 1000), b.length) : b.t);
      const q = b.length ? Math.min(1, Math.max(0, t / b.length)) : 0;
      if (fill.current) fill.current.style.transform = `scaleX(${q})`;
      if (knob.current) knob.current.style.left = `${q * 100}%`;
      const sec = Math.floor(t);
      if (label?.current && sec !== lastSec) {
        lastSec = sec;
        label.current.textContent = `${clock(sec)} / ${b.length ? clock(b.length) : "–:––"}`;
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [label]);

  const at = (e: React.PointerEvent) => {
    const box = track.current!.getBoundingClientRect();
    const q = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    drag.current = q * length;
    onScrub?.(drag.current);
  };
  const end = () => {
    if (drag.current == null) return;
    const to = drag.current;
    drag.current = null;
    setHeld(false);
    // Hold the new spot until the real clock catches up, so it doesn't flick back.
    base.current = { ...base.current, t: to, at: performance.now() };
    onCommit(to);
  };

  return (
    <div
      ref={track}
      role="slider"
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(length)}
      aria-valuenow={Math.round(time)}
      aria-disabled={disabled}
      className={`group relative flex h-8 min-w-0 flex-1 touch-none items-center ${disabled || !length ? "pointer-events-none opacity-40" : "cursor-pointer"}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setHeld(true);
        at(e);
      }}
      onPointerMove={(e) => drag.current != null && at(e)}
      onPointerUp={end}
      onPointerCancel={end}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={`relative w-full overflow-hidden rounded-full bg-white/25 transition-[height] duration-150 ${held ? "h-[5px]" : "h-[3px] group-hover:h-[5px]"}`}>
        <div className="absolute inset-y-0 left-0 rounded-full bg-white/30" style={{ width: `${Math.min(100, (buffered / (length || 1)) * 100)}%` }} />
        <div ref={fill} className="absolute inset-0 origin-left rounded-full bg-white will-change-transform" style={{ transform: "scaleX(0)" }} />
      </div>
      <div
        ref={knob}
        className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_4px_rgba(255,255,255,0.18)] transition-[width,height] duration-150 ${
          held ? "h-[18px] w-[18px]" : "h-3 w-3"
        }`}
        style={{ left: 0 }}
      />
    </div>
  );
}
