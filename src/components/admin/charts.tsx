"use client";

import { area, curveMonotoneX, format, line, max, scaleBand, scaleLinear, scaleSequential, interpolateRgbBasis } from "d3";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";

/**
 * The dashboard's charts. d3 does the maths (scales, shapes, ticks); React draws the SVG.
 * Specs (see the dataviz guide): 2px lines, ≤24px columns with a 4px rounded top and a
 * square base, hairline recessive grid, 2px surface gaps between stacked segments,
 * area fills as a ~10% wash, a crosshair + one tooltip listing every series on time
 * charts, and a per-mark tooltip on bars and cells. Text never wears the series colour.
 */

/* Palette: the validated categorical order (dark steps), status colours, a sequential ramp. */
export const SERIES = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
export const STATUS = { good: "#0aac23", warning: "#fbb315", serious: "#f18a59", critical: "#dc3c3d" } as const;
/** Sequential blue for magnitude on a dark surface: near-zero recedes, more is lighter. */
export const RAMP = interpolateRgbBasis(["#16202c", "#0e3d7e", "#1757ac", "#2370cd", "#338ced", "#6aabf1", "#b6d5f8"]);

/* Formatting --------------------------------------------------------- */

const KAMPALA = "Africa/Kampala";
export const fmtInt = (n: number) => (Math.abs(n) >= 10_000 ? format(".3~s")(n).replace("G", "B") : format(",")(Math.round(n)));
export const fmtPct = (n: number) => format(".0%")(n);
export const fmtDec = (n: number) => format(",.1f")(n);
export const fmtBytes = (n: number) => {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`;
};
export const fmtDuration = (sec: number) => {
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
};
export const fmtMinutes = (min: number) => (min >= 120 ? `${fmtDec(min / 60)} h` : `${Math.round(min)} min`);
const tf = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: KAMPALA, ...opts });
const hourFmt = tf({ hour: "2-digit", minute: "2-digit" });
const dayFmt = tf({ day: "numeric", month: "short" });
const dayLong = tf({ weekday: "short", day: "numeric", month: "short" });
const fullFmt = tf({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const fmtBucket = (ms: number, step: number, long = false) =>
  step < 86_400_000 ? `${long ? `${dayLong.format(ms)}, ` : ""}${hourFmt.format(ms)}` : long ? dayLong.format(ms) : dayFmt.format(ms);
export const fmtWhen = (ms: number) => fullFmt.format(ms);
export function fmtAgo(ms: number | null, now = Date.now()) {
  if (!ms) return "—";
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 30 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return dayFmt.format(ms);
}

/* Layout helpers ----------------------------------------------------- */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    setW(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Column / bar path: 4px rounded data end, square at the baseline. */
function colPath(x: number, y: number, w: number, h: number, r = 4) {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/* Tooltip ------------------------------------------------------------ */

export type TipRow = { color?: string; label: string; value: string; key?: "line" | "box" };
type Tip = { x: number; y: number; title: string; rows: TipRow[] } | null;

function Tooltip({ tip, width }: { tip: Tip; width: number }) {
  if (!tip) return null;
  const left = Math.min(Math.max(tip.x + 14, 4), Math.max(4, width - 200));
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-20 min-w-[140px] max-w-[220px] rounded-[10px] border border-[var(--a-border)] bg-[var(--a-pop)] px-3 py-2 shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
      style={{ left, top: Math.max(0, tip.y - 8) }}
    >
      <p className="text-[11px] text-[var(--a-text-2)]">{tip.title}</p>
      {tip.rows.map((r, i) => (
        <div key={i} className="mt-1 flex items-center gap-2">
          {r.color &&
            (r.key === "box" ? (
              <span className="h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ background: r.color }} />
            ) : (
              <span className="h-[2px] w-3 shrink-0 rounded-full" style={{ background: r.color }} />
            ))}
          <span className="text-[13px] font-semibold tabular-nums text-[var(--a-text)]">{r.value}</span>
          <span className="truncate text-[11.5px] text-[var(--a-text-2)]">{r.label}</span>
        </div>
      ))}
    </div>
  );
}

/* Legend ------------------------------------------------------------- */

export function Legend({ items, kind = "line" }: { items: { label: string; color: string }[]; kind?: "line" | "box" }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--a-text-2)]">
      {items.map((it) => (
        <span key={it.label} className="flex items-center gap-1.5">
          {kind === "box" ? (
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: it.color }} />
          ) : (
            <span className="h-[2px] w-3.5 rounded-full" style={{ background: it.color }} />
          )}
          {it.label}
        </span>
      ))}
    </div>
  );
}

/* Time charts -------------------------------------------------------- */

export type Series = { key: string; label: string; color: string; values: number[] };

/**
 * One y-axis over time. kind "line" (1+ series, optional area wash for a single series),
 * "columns" (one series) or "stacked" (columns split by series, 2px gaps).
 */
export function TimeChart({
  buckets,
  step,
  series,
  kind = "line",
  height = 220,
  fmt = fmtInt,
  wash = true,
  partialLast = false,
  ariaLabel,
}: {
  buckets: number[];
  step: number;
  series: Series[];
  kind?: "line" | "columns" | "stacked";
  height?: number;
  fmt?: (n: number) => string;
  wash?: boolean;
  /** The last bucket is still running (today / this hour): drawn lighter and dashed, labelled "so far". */
  partialLast?: boolean;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const clip = useId().replace(/:/g, "");
  const m = { t: 10, r: 8, b: 24, l: 44 };
  const iw = Math.max(0, width - m.l - m.r);
  const ih = height - m.t - m.b;
  const n = buckets.length;

  const { x, y, ticks, totals } = useMemo(() => {
    const x = scaleBand<number>().domain(buckets.map((_, i) => i)).range([0, iw]).paddingInner(kind === "line" ? 0 : 0.28).paddingOuter(kind === "line" ? 0 : 0.14);
    const totals = buckets.map((_, i) => (kind === "stacked" ? series.reduce((s, se) => s + (se.values[i] ?? 0), 0) : 0));
    const top = kind === "stacked" ? (max(totals) ?? 0) : (max(series.flatMap((s) => s.values)) ?? 0);
    const y = scaleLinear().domain([0, Math.max(top, fmt === fmtInt ? 4 : 1)]).nice(4).range([ih, 0]);
    return { x, y, ticks: y.ticks(4), totals };
  }, [buckets, series, iw, ih, kind, fmt]);

  const cx = (i: number) => (x(i) ?? 0) + x.bandwidth() / 2;
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 70))));
  const colW = Math.min(24, x.bandwidth());

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const i = Math.max(0, Math.min(n - 1, Math.floor((px / Math.max(1, iw)) * n)));
    setHover(i);
  };
  const tip: Tip =
    hover == null
      ? null
      : {
          x: m.l + cx(hover),
          y: m.t,
          title: `${fmtBucket(buckets[hover], step, true)}${partialLast && hover === n - 1 ? " (so far)" : ""}`,
          rows: [
            ...(kind === "stacked" && series.length > 1 ? [{ label: "Total", value: fmt(totals[hover]) }] : []),
            ...series.map((s) => ({ color: s.color, label: s.label, value: fmt(s.values[hover] ?? 0), key: (kind === "line" ? "line" : "box") as "line" | "box" })),
          ],
        };

  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block overflow-visible">
          <defs>
            <clipPath id={clip}>
              <rect x={-4} y={-4} width={iw + 8} height={ih + 8} />
            </clipPath>
          </defs>
          <g transform={`translate(${m.l},${m.t})`}>
            {/* Grid + y ticks */}
            {ticks.map((t) => (
              <g key={t} transform={`translate(0,${y(t)})`}>
                <line x2={iw} stroke={t === 0 ? "var(--a-axis)" : "var(--a-grid)"} strokeWidth={1} shapeRendering="crispEdges" />
                <text x={-8} dy="0.32em" textAnchor="end" className="fill-[var(--a-text-2)] text-[10.5px] tabular-nums">
                  {fmt(t)}
                </text>
              </g>
            ))}
            {/* X labels */}
            {buckets.map((b, i) =>
              i % labelEvery === 0 ? (
                <text key={b} x={cx(i)} y={ih + 16} textAnchor="middle" className="fill-[var(--a-text-2)] text-[10.5px]">
                  {fmtBucket(b, step)}
                </text>
              ) : null,
            )}

            <g clipPath={`url(#${clip})`}>
              {kind === "line" &&
                series.map((s) => {
                  const pts = s.values.map((v, i) => [cx(i), y(v)] as [number, number]);
                  // The unfinished last period is dashed, so a "drop" there doesn't read as a real fall.
                  const cut = partialLast && pts.length > 2 ? pts.length - 1 : pts.length;
                  const l = line().curve(curveMonotoneX)(pts.slice(0, cut)) ?? "";
                  const tail = cut < pts.length ? (line()(pts.slice(cut - 1)) ?? "") : "";
                  const a = area().curve(curveMonotoneX).y0(ih)(pts.slice(0, cut)) ?? "";
                  return (
                    <g key={s.key}>
                      {wash && series.length === 1 && <path d={a} fill={s.color} opacity={0.1} />}
                      <path d={l} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                      {tail && <path d={tail} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray="3 4" strokeLinecap="round" opacity={0.7} />}
                    </g>
                  );
                })}
              {kind === "columns" &&
                series[0]?.values.map((v, i) => {
                  const h = ih - y(v);
                  return (
                    <path
                      key={i}
                      d={colPath(cx(i) - colW / 2, y(v), colW, h)}
                      fill={series[0].color}
                      opacity={(hover == null || hover === i ? 1 : 0.55) * (partialLast && i === n - 1 ? 0.5 : 1)}
                    />
                  );
                })}
              {kind === "stacked" &&
                buckets.map((_, i) => {
                  let acc = 0;
                  const segs = series
                    .map((s) => ({ s, v: s.values[i] ?? 0 }))
                    .filter((d) => d.v > 0);
                  return (
                    <g key={i} opacity={(hover == null || hover === i ? 1 : 0.55) * (partialLast && i === n - 1 ? 0.5 : 1)}>
                      {segs.map((d, j) => {
                        const y0 = y(acc);
                        acc += d.v;
                        const y1 = y(acc);
                        const last = j === segs.length - 1;
                        // 2px surface gap between segments (taken off the top of each lower segment).
                        const h = Math.max(0, y0 - y1 - (last ? 0 : 2));
                        return last ? (
                          <path key={d.s.key} d={colPath(cx(i) - colW / 2, y1, colW, y0 - y1)} fill={d.s.color} />
                        ) : (
                          <rect key={d.s.key} x={cx(i) - colW / 2} y={y1 + 2} width={colW} height={h} fill={d.s.color} />
                        );
                      })}
                    </g>
                  );
                })}
            </g>

            {/* Crosshair + markers */}
            {hover != null && (
              <g pointerEvents="none">
                {kind === "line" && <line x1={cx(hover)} x2={cx(hover)} y2={ih} stroke="var(--a-axis)" strokeWidth={1} />}
                {kind === "line" &&
                  series.map((s) => (
                    <circle key={s.key} cx={cx(hover)} cy={y(s.values[hover] ?? 0)} r={4.5} fill={s.color} stroke="var(--a-card)" strokeWidth={2} />
                  ))}
              </g>
            )}
            <rect
              width={iw}
              height={ih}
              fill="transparent"
              onPointerMove={onMove}
              onPointerDown={onMove}
              onPointerLeave={() => setHover(null)}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
                if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? n) - 1));
                if (e.key === "Escape") setHover(null);
              }}
              onBlur={() => setHover(null)}
              className="outline-none"
            />
          </g>
        </svg>
      )}
      <Tooltip tip={tip} width={width} />
    </div>
  );
}

/* Sparkline ---------------------------------------------------------- */

export function Sparkline({ values, color = SERIES[0], height = 34, partialLast = true }: { values: number[]; color?: string; height?: number; partialLast?: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const d = useMemo(() => {
    if (!width || values.length < 2) return null;
    const x = scaleLinear().domain([0, values.length - 1]).range([2, width - 6]);
    const y = scaleLinear().domain([0, Math.max(1, max(values) ?? 1)]).range([height - 3, 4]);
    const pts = values.map((v, i) => [x(i), y(v)] as [number, number]);
    // The last point is the period still running: dashed, so it doesn't read as a fall.
    const cut = partialLast && pts.length > 2 ? pts.length - 1 : pts.length;
    return {
      l: line().curve(curveMonotoneX)(pts.slice(0, cut)) ?? "",
      tail: cut < pts.length ? (line()(pts.slice(cut - 1)) ?? "") : "",
      a: area().curve(curveMonotoneX).y0(height)(pts.slice(0, cut)) ?? "",
      end: pts[cut - 1],
    };
  }, [values, width, height, partialLast]);
  return (
    <div ref={ref} className="w-full" style={{ height }} aria-hidden>
      {d && (
        <svg width={width} height={height} className="block overflow-visible">
          <path d={d.a} fill={color} opacity={0.1} />
          <path d={d.l} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
          {d.tail && <path d={d.tail} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="2 3" opacity={0.6} />}
          <circle cx={d.end[0]} cy={d.end[1]} r={3} fill={color} stroke="var(--a-card)" strokeWidth={2} />
        </svg>
      )}
    </div>
  );
}

/* Horizontal bars ---------------------------------------------------- */

export function BarList({
  rows,
  fmt = fmtInt,
  color = SERIES[0],
  extra,
}: {
  rows: { key: string; label: string; value: number; sub?: string }[];
  fmt?: (n: number) => string;
  color?: string;
  extra?: (key: string) => React.ReactNode;
}) {
  const x = scaleLinear().domain([0, Math.max(1, max(rows, (r) => r.value) ?? 1)]).range([0, 100]);
  const [hover, setHover] = useState<string | null>(null);
  if (!rows.length) return <Empty />;
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((r) => (
        <li
          key={r.key}
          className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1"
          onPointerEnter={() => setHover(r.key)}
          onPointerLeave={() => setHover(null)}
        >
          <div className="min-w-0">
            <p className="truncate text-[13px] text-[var(--a-text)]" title={r.label}>
              {r.label}
              {r.sub && <span className="ml-2 text-[11.5px] text-[var(--a-text-2)]">{r.sub}</span>}
            </p>
          </div>
          <div className="flex items-center gap-3 text-right">
            {extra?.(r.key)}
            <span className="min-w-[3.5rem] text-[13px] font-semibold tabular-nums text-[var(--a-text)]">{fmt(r.value)}</span>
          </div>
          <div className="col-span-2 h-2 w-full rounded-[4px] bg-[var(--a-track)]">
            <div
              className="h-full rounded-[4px] transition-[width,opacity] duration-500 ease-out"
              style={{ width: `${Math.max(r.value > 0 ? 1.5 : 0, x(r.value))}%`, background: color, opacity: hover && hover !== r.key ? 0.55 : 1 }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* Segmented bar (parts of one whole) -------------------------------- */

export function SegmentedBar({ parts, fmt = fmtInt }: { parts: { label: string; value: number; color: string }[]; fmt?: (n: number) => string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const [tip, setTip] = useState<string | null>(null);
  if (!total) return <Empty />;
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div>
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-[4px]">
        {shown.map((p) => (
          <div
            key={p.label}
            className="h-full transition-opacity first:rounded-l-[4px] last:rounded-r-[4px]"
            style={{ flex: p.value, background: p.color, opacity: tip && tip !== p.label ? 0.55 : 1 }}
            onPointerEnter={() => setTip(p.label)}
            onPointerLeave={() => setTip(null)}
            title={`${p.label}: ${fmt(p.value)} (${fmtPct(p.value / total)})`}
          />
        ))}
      </div>
      <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-4 gap-y-2">
        {parts.map((p) => (
          <li key={p.label} className="flex items-baseline gap-2">
            <span className="h-2.5 w-2.5 shrink-0 translate-y-[1px] rounded-[2px]" style={{ background: p.color }} />
            <span className="truncate text-[12.5px] text-[var(--a-text-2)]">{p.label}</span>
            <span className="ml-auto text-[13px] font-semibold tabular-nums text-[var(--a-text)]">{fmt(p.value)}</span>
            <span className="w-9 text-right text-[11.5px] tabular-nums text-[var(--a-text-2)]">{fmtPct(p.value / total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* Heatmap: weekday × hour -------------------------------------------- */

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function Heatmap({ grid }: { grid: number[][] }) {
  const [tip, setTip] = useState<{ d: number; h: number } | null>(null);
  const top = Math.max(1, ...grid.flat());
  const color = scaleSequential(RAMP).domain([0, top]);
  const peak = useMemo(() => {
    let best = { d: 0, h: 0, v: -1 };
    grid.forEach((row, d) => row.forEach((v, h) => v > best.v && (best = { d, h, v })));
    return best;
  }, [grid]);
  return (
    <div>
      <div className="grid grid-cols-[32px_repeat(24,minmax(0,1fr))] gap-[2px]" role="grid" aria-label="Active people by day and hour, Kampala time">
        {grid.map((row, d) => (
          <div key={d} className="contents" role="row">
            <span className="self-center pr-1 text-[10.5px] text-[var(--a-text-2)]">{DAYS[d]}</span>
            {row.map((v, h) => (
              <div
                key={h}
                role="gridcell"
                tabIndex={-1}
                aria-label={`${DAYS[d]} ${String(h).padStart(2, "0")}:00 — ${v} active`}
                onPointerEnter={() => setTip({ d, h })}
                onPointerLeave={() => setTip(null)}
                className="aspect-square rounded-[3px] transition-[outline] duration-100"
                style={{ background: v ? color(v) : "var(--a-track)", outline: tip?.d === d && tip?.h === h ? "2px solid var(--a-text)" : "none", outlineOffset: -1 }}
              />
            ))}
          </div>
        ))}
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className="pt-1 text-center text-[9.5px] text-[var(--a-text-2)]">
            {h % 3 === 0 ? String(h).padStart(2, "0") : ""}
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[var(--a-text-2)]">
        <span className="min-h-[18px]">
          {tip ? (
            <>
              <b className="font-semibold text-[var(--a-text)] tabular-nums">{grid[tip.d][tip.h]}</b> active · {DAYS[tip.d]} {String(tip.h).padStart(2, "0")}:00–
              {String((tip.h + 1) % 24).padStart(2, "0")}:00
            </>
          ) : peak.v > 0 ? (
            <>
              Busiest: <b className="font-semibold text-[var(--a-text)]">{DAYS[peak.d]} {String(peak.h).padStart(2, "0")}:00</b> ({peak.v} active)
            </>
          ) : null}
        </span>
        <span className="flex items-center gap-2">
          Fewer
          <span className="h-2 w-28 rounded-full" style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((t) => RAMP(t)).join(",")})` }} />
          More
        </span>
      </div>
    </div>
  );
}

/* Retention cohorts -------------------------------------------------- */

export function Cohorts({ cohorts }: { cohorts: { start: number; size: number; weeks: (number | null)[] }[] }) {
  if (!cohorts.some((c) => c.size)) return <Empty text="Not enough sign-ups yet to show retention." />;
  const ink = (v: number) => (v > 0.55 ? "#0b0b0b" : "#ffffff");
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-separate border-spacing-[2px] text-[11.5px] tabular-nums">
        <thead>
          <tr className="text-[var(--a-text-2)]">
            <th className="px-2 py-1 text-left font-medium">Joined week of</th>
            <th className="px-2 py-1 text-right font-medium">People</th>
            {Array.from({ length: 8 }, (_, w) => (
              <th key={w} className="px-1 py-1 text-center font-medium">
                {w === 0 ? "Wk 0" : `+${w}`}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cohorts.map((c) => (
            <tr key={c.start}>
              <td className="whitespace-nowrap px-2 py-1.5 text-[var(--a-text)]">{dayFmt.format(c.start)}</td>
              <td className="px-2 py-1.5 text-right text-[var(--a-text)]">{c.size}</td>
              {Array.from({ length: 8 }, (_, w) => {
                const v = c.weeks[w];
                if (v == null || !c.size) return <td key={w} />;
                return (
                  <td
                    key={w}
                    className="rounded-[3px] px-1 py-1.5 text-center font-medium"
                    style={{ background: v ? RAMP(0.15 + v * 0.85) : "var(--a-track)", color: v ? ink(0.15 + v * 0.85) : "var(--a-text-2)" }}
                    title={`${Math.round(v * c.size)} of ${c.size} active in week ${w}`}
                  >
                    {fmtPct(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* Meter (one value against a capacity) ------------------------------- */

export function Meter({ value, max: cap, warn = 0.75, danger = 0.9 }: { value: number; max: number; warn?: number; danger?: number }) {
  const r = cap ? Math.min(1, value / cap) : 0;
  const c = r >= danger ? STATUS.critical : r >= warn ? STATUS.warning : SERIES[0];
  return (
    <div className="h-2 w-full rounded-[4px]" style={{ background: "var(--a-track)" }} role="meter" aria-valuenow={Math.round(r * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-[4px] transition-[width] duration-700 ease-out" style={{ width: `${r * 100}%`, background: c }} />
    </div>
  );
}

/* Status label (never colour alone) ---------------------------------- */

export function StatusBadge({ level, children }: { level: keyof typeof STATUS; children: React.ReactNode }) {
  const icon =
    level === "good" ? (
      <path d="m4.5 8.5 2.5 2.5 4.5-5.5" />
    ) : level === "critical" ? (
      <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" />
    ) : (
      <path d="M8 4.5v4.2M8 11.2v.1" />
    );
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium text-[var(--a-text)]" style={{ background: `color-mix(in oklab, ${STATUS[level]} 18%, transparent)` }}>
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke={STATUS[level]} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {icon}
      </svg>
      {children}
    </span>
  );
}

export function Empty({ text = "No data in this period yet." }: { text?: string }) {
  return <p className="py-6 text-center text-[12.5px] text-[var(--a-text-2)]">{text}</p>;
}
