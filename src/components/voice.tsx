"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clock } from "@/lib/format";
import { useFileUrl } from "./secure";
import { LIMITS, type FileMeta } from "@/lib/types";

// ---------------------------------------------------------------- recording

/** Formats every phone can play first (AAC in MP4), Opus as the fallback. */
const MIME_CANDIDATES = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];

export const voiceSupported = () =>
  typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

export type VoiceNote = { file: File; duration: number; waveform: number[] };

const BARS = 48; // peaks stored per note

/** Squash raw loudness samples into BARS peaks, scaled 6–100 so quiet parts still show. */
function toWaveform(samples: number[]) {
  if (!samples.length) return Array(BARS).fill(6);
  const out: number[] = [];
  for (let i = 0; i < BARS; i++) {
    const from = Math.floor((i * samples.length) / BARS);
    const to = Math.max(from + 1, Math.floor(((i + 1) * samples.length) / BARS));
    out.push(Math.max(...samples.slice(from, to)));
  }
  const max = Math.max(...out, 0.01);
  return out.map((v) => Math.round(6 + 94 * Math.sqrt(v / max)));
}

/**
 * Microphone recorder with live levels.
 * `levels` is the scrolling meter shown while recording (0–1 each).
 */
export function useVoiceRecorder(onAutoStop: (note: VoiceNote) => void) {
  const [state, setState] = useState<"idle" | "starting" | "recording">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [error, setError] = useState("");
  const rec = useRef<{
    recorder: MediaRecorder;
    stream: MediaStream;
    ctx: AudioContext;
    chunks: Blob[];
    samples: number[];
    startedAt: number;
    timer: number;
    mime: string;
  } | null>(null);
  const autoStop = useRef(onAutoStop);
  useEffect(() => {
    autoStop.current = onAutoStop;
  }, [onAutoStop]);

  const cleanup = useCallback(() => {
    const r = rec.current;
    if (!r) return;
    window.clearInterval(r.timer);
    r.stream.getTracks().forEach((t) => t.stop());
    r.ctx.close().catch(() => {});
    rec.current = null;
    setState("idle");
    setElapsed(0);
    setLevels([]);
  }, []);

  const stop = useCallback((): Promise<VoiceNote | null> => {
    const r = rec.current;
    if (!r) return Promise.resolve(null);
    const duration = Math.round(((performance.now() - r.startedAt) / 1000) * 10) / 10;
    return new Promise((resolve) => {
      r.recorder.onstop = () => {
        const type = r.mime.split(";")[0] || "audio/webm";
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(r.chunks, { type });
        const waveform = toWaveform(r.samples);
        cleanup();
        // Too short to be intentional (a tap, not a recording).
        if (duration < 0.6 || blob.size < 500) return resolve(null);
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        resolve({ file: new File([blob], `Voice ${stamp}.${ext}`, { type }), duration, waveform });
      };
      if (r.recorder.state !== "inactive") r.recorder.stop();
      else r.recorder.onstop?.(new Event("stop"));
    });
  }, [cleanup]);

  const cancel = useCallback(() => {
    const r = rec.current;
    if (!r) return;
    r.recorder.onstop = null;
    if (r.recorder.state !== "inactive") r.recorder.stop();
    cleanup();
  }, [cleanup]);

  const start = useCallback(async () => {
    if (rec.current || !voiceSupported()) return;
    setError("");
    setState("starting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      setState("idle");
      setError(
        (e as DOMException)?.name === "NotAllowedError"
          ? "Microphone access is blocked. Allow it in your browser or phone settings."
          : "Couldn't access the microphone.",
      );
      return;
    }
    const mime = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 48_000 } : undefined);
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);

    const r = {
      recorder,
      stream,
      ctx,
      chunks: [] as Blob[],
      samples: [] as number[],
      startedAt: performance.now(),
      timer: 0,
      mime: recorder.mimeType || mime,
    };
    recorder.ondataavailable = (e) => e.data.size && r.chunks.push(e.data);
    r.timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const level = Math.min(1, Math.sqrt(sum / buf.length) * 4);
      r.samples.push(level);
      setLevels((l) => [...l.slice(-59), level]);
      const secs = (performance.now() - r.startedAt) / 1000;
      setElapsed(secs);
      if (secs >= LIMITS.voiceMaxSeconds) stop().then((note) => note && autoStop.current(note));
    }, 100);
    recorder.start(250);
    rec.current = r;
    setState("recording");
  }, [stop]);

  useEffect(() => () => cancel(), [cancel]); // leaving the chat discards an unsent recording

  return { state, elapsed, levels, error, clearError: () => setError(""), start, stop, cancel };
}

/** The bar that replaces the message box while recording. */
export function RecordingBar({
  elapsed,
  levels,
  onCancel,
  onSend,
}: {
  elapsed: number;
  levels: number[];
  onCancel: () => void;
  onSend: () => void;
}) {
  const shown = [...Array(Math.max(0, 60 - levels.length)).fill(0), ...levels];
  return (
    <div className="mx-auto flex min-h-[46px] max-w-3xl items-center gap-2 rounded-[24px] bg-ui-field py-1.5 pl-1.5 pr-1.5 ring-1 ring-white/15 animate-[fade-in_150ms_ease-out]">
      <button
        type="button"
        onClick={onCancel}
        aria-label="Delete recording"
        className="grid h-[34px] w-[38px] shrink-0 place-items-center rounded-full text-white/70 transition hover:bg-white/[0.08] hover:text-red-300"
      >
        <TrashIcon className="h-[18px] w-[18px]" />
      </button>
      <span className="flex shrink-0 items-center gap-1.5 text-[13.5px] tabular-nums text-white/85">
        <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
        {clock(elapsed)}
      </span>
      <div className="flex h-7 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden" aria-hidden>
        {shown.map((l, i) => (
          <span key={i} className="w-[2.5px] shrink-0 rounded-full bg-white/70" style={{ height: `${Math.max(3, l * 28)}px` }} />
        ))}
      </div>
      <button
        type="button"
        onClick={onSend}
        aria-label="Send voice message"
        className="grid h-[34px] w-[46px] shrink-0 place-items-center rounded-full bg-[var(--accent-strong)] text-black transition active:scale-95"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
          <path d="M3.4 20.4 21 12 3.4 3.6l.02 6.53L15 12 3.42 13.87z" />
        </svg>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- playback

let playing: HTMLAudioElement | null = null; // only one voice note plays at a time
const SPEEDS = [1, 1.5, 2];

/** Stable pseudo-waveform for audio files that weren't recorded in the app. */
function fallbackWave(id: string) {
  let h = 0;
  for (const c of id || "x") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return Array.from({ length: BARS }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    return 18 + ((h >>> 16) % 70) * (0.6 + 0.4 * Math.sin(i / 3));
  });
}

/** WhatsApp-style voice bubble: play button, waveform you can scrub, time and speed. */
export function VoicePlayer({
  file,
  localUrl,
  mine,
  uploading,
  progress,
  time,
}: {
  file: FileMeta;
  localUrl?: string;
  mine: boolean;
  uploading: boolean;
  progress?: number;
  time: React.ReactNode;
}) {
  const url = useFileUrl(file, localUrl);
  const audio = useRef<HTMLAudioElement | null>(null);
  const bars = useRef<HTMLDivElement>(null);
  const [isPlaying, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(file.duration ?? 0);
  const [speed, setSpeed] = useState(1);
  const wave = file.waveform?.length ? file.waveform : fallbackWave(file.id || file.name);

  // An encrypted note gets its URL once decrypted.
  useEffect(() => {
    if (url && audio.current && !audio.current.src) audio.current.src = url;
  }, [url]);

  const getAudio = () => {
    if (!audio.current) {
      const a = url ? new Audio(url) : new Audio();
      a.preload = "metadata";
      a.onloadedmetadata = () => Number.isFinite(a.duration) && a.duration > 0 && setDuration(a.duration);
      a.onplay = () => setPlaying(true);
      a.onpause = () => setPlaying(false);
      a.onended = () => {
        setPlaying(false);
        setPosition(0);
        a.currentTime = 0;
      };
      audio.current = a;
    }
    return audio.current;
  };

  // Smooth progress while playing.
  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    const tick = () => {
      if (audio.current) setPosition(audio.current.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying]);

  useEffect(
    () => () => {
      audio.current?.pause();
      if (playing === audio.current) playing = null;
    },
    [],
  );

  const toggle = () => {
    if (uploading) return;
    const a = getAudio();
    if (a.paused) {
      if (playing && playing !== a) playing.pause();
      playing = a;
      a.playbackRate = speed;
      setStarted(true);
      a.play().catch(() => setPlaying(false));
    } else a.pause();
  };

  const seekTo = (clientX: number) => {
    const el = bars.current;
    if (!el || !duration || uploading) return;
    const { left, width } = el.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (clientX - left) / width)) * duration;
    getAudio().currentTime = t;
    setPosition(t);
    setStarted(true);
  };

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    if (audio.current) audio.current.playbackRate = next;
  };

  const played = duration ? position / duration : 0;
  const accent = mine ? "bg-white" : "bg-[var(--accent-soft)]";

  return (
    <div className="flex w-[min(272px,68vw)] items-center gap-2.5 px-1.5 pb-0.5 pt-1.5">
      <button
        type="button"
        onClick={toggle}
        aria-label={isPlaying ? "Pause voice message" : "Play voice message"}
        className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/20 transition active:scale-95"
      >
        {uploading ? (
          <UploadRing value={progress ?? 0} />
        ) : isPlaying ? (
          <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-white" aria-hidden>
            <rect x="6" y="5" width="4" height="14" rx="1.2" />
            <rect x="14" y="5" width="4" height="14" rx="1.2" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" className="ml-0.5 h-[18px] w-[18px] fill-white" aria-hidden>
            <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />
          </svg>
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div
          ref={bars}
          role="slider"
          aria-label="Voice message position"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(position)}
          tabIndex={0}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            seekTo(e.clientX);
          }}
          onPointerMove={(e) => e.buttons && seekTo(e.clientX)}
          onKeyDown={(e) => {
            if (!duration) return;
            const step = e.key === "ArrowRight" ? 2 : e.key === "ArrowLeft" ? -2 : 0;
            if (!step) return;
            const a = getAudio();
            a.currentTime = Math.min(duration, Math.max(0, a.currentTime + step));
            setPosition(a.currentTime);
          }}
          className="relative flex h-8 cursor-pointer touch-none items-center gap-[2px]"
        >
          {wave.map((v, i) => (
            <span
              key={i}
              className={`min-w-0 flex-1 rounded-full transition-colors ${i / wave.length < played ? accent : "bg-white/40"}`}
              style={{ height: `${Math.max(12, v)}%` }}
            />
          ))}
          {/* Scrub handle */}
          <span
            className={`pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ${accent} shadow transition-opacity ${
              started ? "opacity-100" : "opacity-0"
            }`}
            style={{ left: `${played * 100}%` }}
          />
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[10.5px] tabular-nums text-white/70">
          <span className="flex items-center gap-1.5">
            {clock(started ? position : duration)}
            {(isPlaying || started) && (
              <button
                type="button"
                onClick={cycleSpeed}
                className="rounded-full bg-white/20 px-1.5 py-[1px] text-[10px] font-semibold text-white"
                aria-label="Playback speed"
              >
                {speed}×
              </button>
            )}
          </span>
          {time}
        </div>
      </div>
    </div>
  );
}

function UploadRing({ value }: { value: number }) {
  const c = 2 * Math.PI * 16;
  return (
    <svg viewBox="0 0 40 40" className="h-10 w-10 -rotate-90" aria-label={`Uploading ${Math.round(value * 100)}%`}>
      <circle cx="20" cy="20" r="16" fill="none" stroke="rgba(255,255,255,.25)" strokeWidth="3" />
      <circle
        cx="20"
        cy="20"
        r="16"
        fill="none"
        stroke="white"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(0.04, value))}
      />
    </svg>
  );
}

export const MicIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
  </svg>
);

const TrashIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
  </svg>
);
