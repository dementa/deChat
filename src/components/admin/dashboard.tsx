"use client";

import { ArrowDown, ArrowLeft, Check, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Report } from "@/server/analytics";
import {
  BarList,
  Cohorts,
  Empty,
  Heatmap,
  Legend,
  Meter,
  SERIES,
  STATUS,
  SegmentedBar,
  Sparkline,
  StatusBadge,
  TimeChart,
  fmtAgo,
  fmtBucket,
  fmtBytes,
  fmtDec,
  fmtDuration,
  fmtInt,
  fmtMinutes,
  fmtPct,
  fmtWhen,
} from "./charts";

type Data = Report & { tookMs: number };
type RangeKey = "24h" | "7d" | "30d" | "90d";
const RANGES: { key: RangeKey; label: string }[] = [
  { key: "24h", label: "24 hours" },
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
];
const SECTIONS = [
  ["overview", "Overview"],
  ["growth", "Growth"],
  ["engagement", "Engagement"],
  ["features", "Features"],
  ["movies", "Movies"],
  ["calls", "Calls"],
  ["errors", "Errors"],
  ["performance", "Performance"],
  ["system", "System"],
  ["people", "People"],
] as const;
const REFRESH_MS = 30_000;

/** deChat admin: how the app is doing — growth, use, movies, errors, speed and the server. */
export function AdminDashboard() {
  const [range, setRange] = useState<RangeKey>("7d");
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef<AbortController | null>(null);

  const load = useCallback(async (r: RangeKey) => {
    inFlight.current?.abort();
    const ctl = new AbortController();
    inFlight.current = ctl;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/analytics?range=${r}`, { signal: ctl.signal, cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 403 ? "This page is for deChat admins." : res.status === 401 ? "Sign in first." : `The server answered ${res.status}.`);
      setData((await res.json()) as Data);
      setFailure(null);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setFailure((e as Error).message || "Couldn't load the report.");
    } finally {
      if (inFlight.current === ctl) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetching the report for the chosen range
    void load(range);
  }, [range, load]);

  // Live: refresh every 30 s while the tab is visible.
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => document.visibilityState === "visible" && void load(range), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [live, range, load]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  const active = useScrollSpy();

  return (
    <div id="admin-scroll" className="admin-root keep-dark fixed inset-0 select-text overflow-y-auto overscroll-contain bg-[var(--a-page)] text-[var(--a-text)]">
      <header className="sticky top-0 z-30 border-b border-[var(--a-border)] bg-[color-mix(in_oklab,var(--a-page)_88%,transparent)] backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 lg:px-8">
          <Link href="/" className="text-[13px] text-[var(--a-text-2)] hover:text-[var(--a-text)]" aria-label="Back to deChat">
            <ArrowLeft className="mr-1 inline h-3.5 w-3.5 -translate-y-px" />deChat
          </Link>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Admin dashboard</h1>
          {data && (
            <span className="flex items-center gap-1.5 rounded-full bg-[var(--a-card)] px-2.5 py-1 text-[12px] ring-1 ring-[var(--a-border)]">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ background: STATUS.good }} />
                <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: STATUS.good }} />
              </span>
              <b className="font-semibold tabular-nums">{data.kpis.active.online}</b> online now
            </span>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div role="radiogroup" aria-label="Time range" className="flex rounded-[10px] bg-[var(--a-card)] p-0.5 ring-1 ring-[var(--a-border)]">
              {RANGES.map((r) => (
                <button
                  key={r.key}
                  role="radio"
                  aria-checked={range === r.key}
                  onClick={() => setRange(r.key)}
                  className={`rounded-[8px] px-3 py-1.5 text-[12.5px] font-medium transition ${
                    range === r.key ? "bg-[var(--a-raised)] text-[var(--a-text)] shadow-sm" : "text-[var(--a-text-2)] hover:text-[var(--a-text)]"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => setLive((v) => !v)}
              aria-pressed={live}
              className="flex items-center gap-1.5 rounded-[10px] bg-[var(--a-card)] px-3 py-1.5 text-[12.5px] ring-1 ring-[var(--a-border)] hover:bg-[var(--a-raised)]"
              title="Refresh every 30 seconds"
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: live ? STATUS.good : "var(--a-axis)" }} />
              {live ? "Live" : "Paused"}
            </button>
            <button
              onClick={() => void load(range)}
              className="rounded-[10px] bg-[var(--a-card)] px-3 py-1.5 text-[12.5px] ring-1 ring-[var(--a-border)] hover:bg-[var(--a-raised)] disabled:opacity-50"
              disabled={loading}
            >
              {loading ? "Updating…" : "Refresh"}
            </button>
          </div>
        </div>
        <nav className="no-scrollbar mx-auto flex max-w-[1400px] gap-1 overflow-x-auto px-4 pb-2 lg:px-8" aria-label="Sections">
          {SECTIONS.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              className={`shrink-0 rounded-full px-3 py-1 text-[12.5px] transition ${
                active === id ? "bg-[var(--a-text)] font-medium text-[var(--a-page)]" : "text-[var(--a-text-2)] hover:bg-[var(--a-card)] hover:text-[var(--a-text)]"
              }`}
            >
              {label}
            </a>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-[1400px] px-4 pb-24 pt-6 lg:px-8">
        {failure && !data ? (
          <div className="mx-auto mt-24 max-w-md rounded-[16px] bg-[var(--a-card)] p-6 text-center ring-1 ring-[var(--a-border)]">
            <p className="text-[15px] font-semibold">Couldn&apos;t load the dashboard</p>
            <p className="mt-1 text-[13px] text-[var(--a-text-2)]">{failure}</p>
            <button onClick={() => void load(range)} className="mt-4 rounded-[10px] bg-[var(--a-text)] px-4 py-2 text-[13px] font-semibold text-[var(--a-page)]">
              Try again
            </button>
          </div>
        ) : !data ? (
          <p className="mt-24 text-center text-[13px] text-[var(--a-text-2)]">Loading the report…</p>
        ) : (
          <div className={`transition-opacity duration-300 ${loading ? "opacity-60" : "opacity-100"}`}>
            <p className="mb-5 text-[12px] text-[var(--a-text-2)]">
              {fmtWhen(data.window.from)} – {fmtWhen(data.window.to)} · Kampala time · compared with the {RANGES.find((r) => r.key === range)?.label.replace(/^(\d+)/, "previous $1")} ·
              updated {fmtAgo(data.generatedAt, now)} ({data.tookMs} ms){failure ? ` · last refresh failed: ${failure}` : ""}
            </p>
            <Overview d={data} />
            <Growth d={data} />
            <Engagement d={data} />
            <Features d={data} />
            <Movies d={data} />
            <Calls d={data} />
            <Errors d={data} now={now} />
            <Performance d={data} />
            <System d={data} />
            <People d={data} now={now} />
          </div>
        )}
      </main>
    </div>
  );
}

function useScrollSpy() {
  const [active, setActive] = useState<string>("overview");
  useEffect(() => {
    const seen = new Map<string, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting ? e.boundingClientRect.top : Infinity);
        const best = [...seen].filter(([, top]) => top !== Infinity).sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]))[0];
        if (best) setActive(best[0]);
      },
      { rootMargin: "-120px 0px -55% 0px" },
    );
    const t = window.setInterval(() => {
      const els = SECTIONS.map(([id]) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
      if (els.length) {
        els.forEach((el) => io.observe(el));
        window.clearInterval(t);
      }
    }, 300);
    return () => {
      window.clearInterval(t);
      io.disconnect();
    };
  }, []);
  return active;
}

/* ------------------------------------------------------------------ */
/* Building blocks                                                     */
/* ------------------------------------------------------------------ */

function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-[120px] pt-8 first:pt-0">
      <div className="mb-4">
        <h2 className="text-[19px] font-semibold tracking-[-0.015em]">{title}</h2>
        {intro && <p className="mt-0.5 text-[13px] text-[var(--a-text-2)]">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

type TableSpec = { cols: string[]; rows: (string | number)[][] };

function Card({
  title,
  sub,
  right,
  table,
  className = "",
  children,
}: {
  title: string;
  sub?: string;
  right?: React.ReactNode;
  table?: TableSpec;
  className?: string;
  children: React.ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <div className={`min-w-0 rounded-[16px] bg-[var(--a-card)] p-4 ring-1 ring-[var(--a-border)] sm:p-5 ${className}`}>
      <div className="mb-4 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold">{title}</h3>
          {sub && <p className="mt-0.5 text-[12px] text-[var(--a-text-2)]">{sub}</p>}
        </div>
        {right}
        {table && (
          <button
            onClick={() => setAsTable((v) => !v)}
            className="shrink-0 rounded-[8px] px-2 py-1 text-[11.5px] text-[var(--a-text-2)] ring-1 ring-[var(--a-border)] hover:text-[var(--a-text)]"
            aria-pressed={asTable}
          >
            {asTable ? "Chart" : "Table"}
          </button>
        )}
      </div>
      {asTable && table ? <DataTable spec={table} /> : children}
    </div>
  );
}

function DataTable({ spec }: { spec: TableSpec }) {
  return (
    <div className="max-h-[320px] overflow-auto rounded-[10px] ring-1 ring-[var(--a-border)]">
      <table className="w-full text-[12px] tabular-nums">
        <thead className="sticky top-0 bg-[var(--a-raised)] text-[var(--a-text-2)]">
          <tr>
            {spec.cols.map((c, i) => (
              <th key={c} className={`px-3 py-2 font-medium ${i ? "text-right" : "text-left"}`}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spec.rows.map((r, i) => (
            <tr key={i} className="border-t border-[var(--a-border)]">
              {r.map((v, j) => (
                <td key={j} className={`px-3 py-1.5 ${j ? "text-right" : "text-left"}`}>
                  {typeof v === "number" ? fmtDec(v).replace(/\.0$/, "") : v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Change vs the previous period. `upIsGood` false for things like errors. */
function Delta({ cur, prev, upIsGood = true }: { cur: number; prev: number; upIsGood?: boolean }) {
  if (!prev && !cur) return <span className="text-[12px] text-[var(--a-text-2)]">no change</span>;
  if (!prev) return <span className="text-[12px] text-[var(--a-text-2)]">new this period</span>;
  const d = (cur - prev) / prev;
  if (Math.abs(d) < 0.005) return <span className="text-[12px] text-[var(--a-text-2)]">± 0%</span>;
  const good = d > 0 === upIsGood;
  return (
    <span className={`text-[12px] font-medium tabular-nums ${good ? "text-[var(--a-good-text)]" : "text-[var(--a-bad-text)]"}`}>
      {d > 0 ? <TrendingUp className="mr-0.5 inline h-3.5 w-3.5 -translate-y-px" /> : <TrendingDown className="mr-0.5 inline h-3.5 w-3.5 -translate-y-px" />} {fmtPct(Math.abs(d))}
    </span>
  );
}

function Kpi({
  label,
  value,
  delta,
  foot,
  spark,
  color = SERIES[0],
}: {
  label: string;
  value: string;
  delta?: React.ReactNode;
  foot?: React.ReactNode;
  spark?: number[];
  color?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-[16px] bg-[var(--a-card)] p-4 ring-1 ring-[var(--a-border)]">
      <p className="text-[12.5px] text-[var(--a-text-2)]">{label}</p>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-[26px] font-semibold leading-tight tracking-[-0.02em]">{value}</span>
        {delta}
      </div>
      {foot && <p className="mt-0.5 text-[11.5px] text-[var(--a-text-2)]">{foot}</p>}
      {spark && (
        <div className="mt-auto pt-3">
          <Sparkline values={spark} color={color} />
        </div>
      )}
    </div>
  );
}

const grid2 = "grid gap-4 lg:grid-cols-2";
const timeRows = (d: Data, cols: [string, number[]][]): TableSpec => ({
  cols: ["When", ...cols.map((c) => c[0])],
  rows: d.window.buckets.map((b, i) => [fmtBucket(b, d.window.step, true), ...cols.map((c) => c[1][i] ?? 0)]),
});

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

function Overview({ d }: { d: Data }) {
  const k = d.kpis;
  const s = d.series;
  return (
    <Section id="overview" title="Overview">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Accounts" value={fmtInt(k.users.total)} delta={<Delta cur={k.users.new} prev={k.users.prevNew} />} foot={`+${fmtInt(k.users.new)} new this period`} spark={s.cumulative} color={SERIES[0]} />
        <Kpi
          label="Active people"
          value={fmtInt(k.active.range)}
          delta={<Delta cur={k.active.range} prev={k.active.prevRange} />}
          foot={`DAU ${fmtInt(k.active.dau)} · WAU ${fmtInt(k.active.wau)} · MAU ${fmtInt(k.active.mau)}`}
          spark={s.active}
          color={SERIES[2]}
        />
        <Kpi label="Messages" value={fmtInt(k.messages.value)} delta={<Delta cur={k.messages.value} prev={k.messages.prev} />} foot="All kinds, sent" spark={s.messages} color={SERIES[6]} />
        <Kpi label="Calls" value={fmtInt(k.calls.value)} delta={<Delta cur={k.calls.value} prev={k.calls.prev} />} foot={`${fmtMinutes(k.calls.minutes)} talked`} spark={s.calls} color={SERIES[1]} />
        <Kpi
          label="Movie watch time"
          value={fmtMinutes(k.watch.minutes)}
          delta={<Delta cur={k.watch.minutes} prev={k.watch.prevMinutes} />}
          foot={`${fmtInt(k.watch.viewers)} viewers`}
          spark={s.watchMinutes}
          color={SERIES[4]}
        />
        <Kpi
          label="Errors"
          value={fmtInt(k.errors.value)}
          delta={<Delta cur={k.errors.value} prev={k.errors.prev} upIsGood={false} />}
          foot={`${fmtInt(k.errors.affected)} people affected`}
          spark={d.errors.server.map((v, i) => v + d.errors.job[i] + d.errors.client[i])}
          color={SERIES[7]}
        />
      </div>
      <div className={`mt-4 ${grid2}`}>
        <Card title="Active people" sub={`Distinct people who opened deChat, per ${d.window.step < 86_400_000 ? "hour" : "day"}`} table={timeRows(d, [["Active", s.active]])}>
          <TimeChart partialLast buckets={d.window.buckets} step={d.window.step} series={[{ key: "a", label: "Active", color: SERIES[2], values: s.active }]} ariaLabel="Active people over time" />
        </Card>
        <Card title="New accounts" sub="Sign-ups" table={timeRows(d, [["New accounts", s.signups]])}>
          <TimeChart partialLast kind="columns" buckets={d.window.buckets} step={d.window.step} series={[{ key: "s", label: "New accounts", color: SERIES[0], values: s.signups }]} ariaLabel="New accounts over time" />
        </Card>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Ratio label="Stickiness (DAU ÷ MAU)" value={k.active.mau ? k.active.dau / k.active.mau : 0} note="How many of this month's people come back daily. 20%+ is healthy for a chat app." />
        <Ratio label="Weekly share (WAU ÷ MAU)" value={k.active.mau ? k.active.wau / k.active.mau : 0} note="People active this week out of this month." />
        <Ratio label="Active this period ÷ all accounts" value={k.users.total ? k.active.range / k.users.total : 0} note="How much of the whole user base is using deChat." />
      </div>
    </Section>
  );
}

function Ratio({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="rounded-[16px] bg-[var(--a-card)] p-4 ring-1 ring-[var(--a-border)]">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12.5px] text-[var(--a-text-2)]">{label}</p>
        <span className="text-[18px] font-semibold tabular-nums">{fmtPct(value)}</span>
      </div>
      <div className="mt-2.5">
        <Meter value={value} max={1} warn={2} danger={2} />
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-[var(--a-text-2)]">{note}</p>
    </div>
  );
}

const DEVICE_LABEL: Record<string, string> = { android: "Android", ios: "iPhone / iPad", desktop: "Computer", other: "Other", unknown: "Unknown" };

function Growth({ d }: { d: Data }) {
  const g = d.growth;
  const methods = ["Google", "Password"].map((m, i) => ({ label: m, value: g.methods.find((x) => x.method === m)?.n ?? 0, color: SERIES[i] }));
  const devices = ["android", "ios", "desktop", "other"].map((k, i) => ({ label: DEVICE_LABEL[k], value: g.devices.find((x) => x.device === k)?.n ?? 0, color: SERIES[i] }));
  return (
    <Section id="growth" title="Growth" intro="Who is joining, how, and on what.">
      <div className={grid2}>
        <Card title="Total accounts" sub="Running total at the end of each period" table={timeRows(d, [["Accounts", d.series.cumulative]])}>
          <TimeChart partialLast buckets={d.window.buckets} step={d.window.step} series={[{ key: "c", label: "Accounts", color: SERIES[0], values: d.series.cumulative }]} ariaLabel="Total accounts over time" />
        </Card>
        <div className="grid gap-4">
          <Card title="How people signed up" sub="New accounts this period">
            <SegmentedBar parts={methods} />
          </Card>
          <Card title="Devices" sub="Active people by device this period">
            <SegmentedBar parts={devices} />
          </Card>
          <Card title="Installed app vs browser" sub="People who opened deChat this period">
            <SegmentedBar
              parts={[
                { label: "Installed app", value: g.installed?.yes ?? 0, color: SERIES[2] },
                { label: "Browser", value: g.installed?.no ?? 0, color: SERIES[1] },
              ]}
            />
          </Card>
        </div>
      </div>
    </Section>
  );
}

function Engagement({ d }: { d: Data }) {
  return (
    <Section id="engagement" title="Engagement" intro="When people use deChat, how much they talk, and whether they come back.">
      <div className={grid2}>
        <Card title="Messages sent" sub="Text, media, voice notes and stickers" table={timeRows(d, [["Messages", d.series.messages]])}>
          <TimeChart partialLast kind="columns" buckets={d.window.buckets} step={d.window.step} series={[{ key: "m", label: "Messages", color: SERIES[6], values: d.series.messages }]} ariaLabel="Messages over time" />
        </Card>
        <Card title="When people are active" sub={`Active people by day and hour, Kampala time${d.window.step < 86_400_000 ? " (last 7 days)" : ""}`}>
          <Heatmap grid={d.heatmap} />
        </Card>
      </div>
      <div className="mt-4">
        <Card title="Retention by sign-up week" sub="Of the people who joined each week, the share who were active in each week after">
          <Cohorts cohorts={d.retention} />
        </Card>
      </div>
    </Section>
  );
}

type SortKey = "uses" | "users" | "change";

function Features({ d }: { d: Data }) {
  const [sort, setSort] = useState<SortKey>("uses");
  const rows = useMemo(() => {
    const change = (f: Data["features"][number]) => (f.prevUses ? (f.uses - f.prevUses) / f.prevUses : f.uses ? Infinity : 0);
    return [...d.features].sort((a, b) => (sort === "uses" ? b.uses - a.uses : sort === "users" ? b.users - a.users : change(b) - change(a)));
  }, [d.features, sort]);
  const top = Math.max(1, ...rows.map((r) => r.uses));
  return (
    <Section id="features" title="Features" intro="What people actually use. Uses = times used; people = distinct people who used it.">
      <Card
        title="Feature use"
        sub="This period, with change vs the previous one"
        right={
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="rounded-[8px] bg-[var(--a-raised)] px-2 py-1 text-[12px] ring-1 ring-[var(--a-border)]"
            aria-label="Sort features"
          >
            <option value="uses">Most used</option>
            <option value="users">Most people</option>
            <option value="change">Fastest growing</option>
          </select>
        }
        table={{ cols: ["Feature", "Area", "Uses", "People", "Previous"], rows: rows.map((f) => [f.label, f.group, f.uses, f.users, f.prevUses]) }}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead className="text-[11.5px] text-[var(--a-text-2)]">
              <tr>
                <th className="pb-2 text-left font-medium">Feature</th>
                <th className="w-[30%] pb-2 text-left font-medium">Uses</th>
                <th className="pb-2 text-right font-medium">People</th>
                <th className="pb-2 text-right font-medium">Change</th>
                <th className="w-[120px] pb-2 pl-4 text-left font-medium">Trend</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.key} className="border-t border-[var(--a-border)]">
                  <td className="py-2 pr-3">
                    <span className="text-[var(--a-text)]">{f.label}</span>
                    <span className="ml-2 rounded-full bg-[var(--a-raised)] px-1.5 py-0.5 text-[10.5px] text-[var(--a-text-2)]">{f.group}</span>
                  </td>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-[4px] bg-[var(--a-track)]">
                        <div className="h-full rounded-[4px]" style={{ width: `${f.uses ? Math.max(1.5, (f.uses / top) * 100) : 0}%`, background: SERIES[0] }} />
                      </div>
                      <span className="w-12 text-right font-semibold tabular-nums">{fmtInt(f.uses)}</span>
                    </div>
                  </td>
                  <td className="py-2 text-right tabular-nums">{fmtInt(f.users)}</td>
                  <td className="py-2 text-right">
                    <Delta cur={f.uses} prev={f.prevUses} />
                  </td>
                  <td className="py-2 pl-4">
                    <Sparkline values={f.spark} height={22} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11.5px] text-[var(--a-text-2)]">
          Calls, Duet, stories, races and movie plays are counted from the day tracking went live; chat features are counted from the full message history.
        </p>
      </Card>
    </Section>
  );
}

function Movies({ d }: { d: Data }) {
  const m = d.movies;
  const hourly = d.window.step < 86_400_000;
  return (
    <Section id="movies" title="Movies" intro="What people watch, how long, and whether they finish.">
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Watch time" value={fmtMinutes(m.totalMinutes)} delta={<Delta cur={m.totalMinutes} prev={m.prevMinutes} />} />
        <Kpi label="Viewers" value={fmtInt(m.viewers)} />
        <Kpi label="Published titles" value={fmtInt(m.library.titles)} />
        <Kpi label="Videos in library" value={fmtInt(m.library.videos)} foot="Movies and episodes" />
      </div>
      <div className={grid2}>
        <Card
          title="Most watched"
          sub="By watch time this period"
          table={{ cols: ["Title", "Minutes", "Viewers", "Plays", "Finished"], rows: m.top.map((t) => [t.title, Math.round(t.minutes), t.viewers, t.plays, t.completions]) }}
        >
          {m.top.length ? (
            <BarList
              rows={m.top.map((t) => ({ key: t.id, label: t.title, sub: [t.kind === "series" ? "Series" : "Movie", t.year].filter(Boolean).join(" · "), value: t.minutes }))}
              fmt={fmtMinutes}
              color={SERIES[4]}
              extra={(id) => {
                const t = m.top.find((x) => x.id === id)!;
                return (
                  <span className="hidden text-[11.5px] tabular-nums text-[var(--a-text-2)] sm:inline">
                    {t.viewers} viewers · {t.plays} plays · {t.completions} finished
                  </span>
                );
              }}
            />
          ) : (
            <Empty text="No watch time recorded in this period yet." />
          )}
        </Card>
        <div className="grid gap-4">
          {!hourly && (
            <Card title="Watch time per day" table={timeRows(d, [["Minutes", d.series.watchMinutes]])}>
              <TimeChart
                partialLast
                kind="columns"
                height={170}
                buckets={d.window.buckets}
                step={d.window.step}
                fmt={(n) => fmtInt(n)}
                series={[{ key: "w", label: "Minutes watched", color: SERIES[4], values: d.series.watchMinutes }]}
                ariaLabel="Movie watch minutes per day"
              />
            </Card>
          )}
          <Card title="Genres" sub="Watch time by genre">
            <BarList rows={m.byGenre.map((g) => ({ key: g.genre, label: g.genre, value: g.minutes }))} fmt={fmtMinutes} color={SERIES[4]} />
          </Card>
        </div>
      </div>
      <div className="mt-4">
        <Card title="All-time reach" sub="People who have played each title, and episodes/movies finished (from saved progress)" table={{ cols: ["Title", "Viewers", "Finished"], rows: m.reach.map((r) => [r.title, r.viewers, r.finished]) }}>
          <BarList rows={m.reach.map((r) => ({ key: r.id, label: r.title, sub: `${r.finished} finished`, value: r.viewers }))} color={SERIES[0]} />
        </Card>
      </div>
    </Section>
  );
}

function Calls({ d }: { d: Data }) {
  const LABEL: Record<string, string> = { answered: "Answered", missed: "Missed", declined: "Declined", busy: "Busy", failed: "Failed", hangup: "Answered" };
  const ORDER = ["answered", "missed", "declined", "busy", "failed"];
  const counts = new Map<string, number>();
  for (const o of d.calls.outcomes) {
    const k = o.outcome === "hangup" ? "answered" : (o.outcome ?? "failed");
    counts.set(k, (counts.get(k) ?? 0) + o.n);
  }
  const colors = [STATUS.good, SERIES[3], SERIES[1], SERIES[6], STATUS.critical];
  return (
    <Section id="calls" title="Calls" intro="Voice and video calls, and how they ended.">
      <div className={grid2}>
        <Card title="Calls" sub="Every call attempt" table={timeRows(d, [["Calls", d.series.calls], ["Minutes", d.series.callMinutes]])}>
          <TimeChart partialLast kind="columns" buckets={d.window.buckets} step={d.window.step} series={[{ key: "c", label: "Calls", color: SERIES[1], values: d.series.calls }]} ariaLabel="Calls over time" />
        </Card>
        <div className="grid gap-4">
          <Card title="How calls ended">
            <SegmentedBar parts={ORDER.map((k, i) => ({ label: LABEL[k], value: counts.get(k) ?? 0, color: colors[i] }))} />
          </Card>
          <Card title="Minutes talked" table={timeRows(d, [["Minutes", d.series.callMinutes]])}>
            <TimeChart
              partialLast
              height={150}
              buckets={d.window.buckets}
              step={d.window.step}
              fmt={fmtInt}
              series={[{ key: "m", label: "Minutes", color: SERIES[1], values: d.series.callMinutes }]}
              ariaLabel="Call minutes over time"
            />
          </Card>
        </div>
      </div>
    </Section>
  );
}

const SOURCE = {
  server: { label: "Server", color: SERIES[7] },
  job: { label: "Background jobs", color: SERIES[3] },
  client: { label: "Browsers", color: SERIES[6] },
} as const;

function Errors({ d, now }: { d: Data; now: number }) {
  const [filter, setFilter] = useState<"all" | keyof typeof SOURCE>("all");
  const [open, setOpen] = useState<string | null>(null);
  const issues = d.errors.issues.filter((i) => filter === "all" || i.source === filter);
  const series = (Object.keys(SOURCE) as (keyof typeof SOURCE)[]).map((k) => ({ key: k, label: SOURCE[k].label, color: SOURCE[k].color, values: d.errors[k] }));
  return (
    <Section id="errors" title="Errors" intro="Server failures, background-job failures and errors on people's phones, grouped into issues.">
      <Card
        title="Errors over time"
        right={<Legend items={series.map((s) => ({ label: s.label, color: s.color }))} kind="box" />}
        table={timeRows(d, series.map((s) => [s.label, s.values] as [string, number[]]))}
      >
        <TimeChart partialLast kind="stacked" buckets={d.window.buckets} step={d.window.step} series={series} ariaLabel="Errors over time by source" />
      </Card>
      <div className="mt-4">
        <Card
          title={`Issues (${issues.length})`}
          sub="The same error with different ids or numbers counts as one issue. Click one for details."
          right={
            <div className="flex flex-wrap gap-1">
              {(["all", "server", "job", "client"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`rounded-full px-2.5 py-1 text-[11.5px] ${filter === f ? "bg-[var(--a-text)] text-[var(--a-page)]" : "text-[var(--a-text-2)] ring-1 ring-[var(--a-border)] hover:text-[var(--a-text)]"}`}
                >
                  {f === "all" ? "All" : SOURCE[f].label}
                </button>
              ))}
            </div>
          }
        >
          {issues.length ? (
            <ul className="divide-y divide-[var(--a-border)]">
              {issues.map((i) => {
                const isNew = i.firstSeen >= d.window.from;
                const expanded = open === i.fingerprint;
                return (
                  <li key={i.fingerprint}>
                    <button onClick={() => setOpen(expanded ? null : i.fingerprint)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3 text-left sm:grid-cols-[minmax(0,1fr)_110px_auto]" aria-expanded={expanded}>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: SOURCE[i.source as keyof typeof SOURCE]?.color }} />
                          <p className="truncate font-mono text-[12.5px] text-[var(--a-text)]">{i.message}</p>
                          {isNew && <StatusBadge level="serious">New</StatusBadge>}
                        </div>
                        <p className="mt-0.5 truncate pl-4 text-[11.5px] text-[var(--a-text-2)]">
                          {SOURCE[i.source as keyof typeof SOURCE]?.label} · {i.route ?? "—"} · last {fmtAgo(i.last_at, now)} · first {fmtAgo(i.firstSeen, now)}
                        </p>
                      </div>
                      <div className="hidden sm:block">
                        <Sparkline values={i.spark} color={SOURCE[i.source as keyof typeof SOURCE]?.color} height={24} />
                      </div>
                      <div className="text-right">
                        <p className="text-[14px] font-semibold tabular-nums">{fmtInt(i.count)}</p>
                        <p className="text-[11px] text-[var(--a-text-2)]">{i.users} people</p>
                      </div>
                    </button>
                    {expanded && (
                      <div className="mb-3 rounded-[10px] bg-[var(--a-page)] p-3 ring-1 ring-[var(--a-border)]">
                        <dl className="mb-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[11.5px]">
                          <dt className="text-[var(--a-text-2)]">First seen</dt>
                          <dd>{fmtWhen(i.firstSeen)}</dd>
                          <dt className="text-[var(--a-text-2)]">Last seen</dt>
                          <dd>{fmtWhen(i.last_at)}</dd>
                          <dt className="text-[var(--a-text-2)]">Release</dt>
                          <dd className="font-mono">{i.release ?? "—"}</dd>
                          <dt className="text-[var(--a-text-2)]">Issue id</dt>
                          <dd className="font-mono">{i.fingerprint}</dd>
                        </dl>
                        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[var(--a-text-2)]">{i.stack || i.message}</pre>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex items-center gap-2 py-6 text-[13px] text-[var(--a-text-2)]">
              <StatusBadge level="good">All clear</StatusBadge> No errors in this period.
            </div>
          )}
        </Card>
      </div>
    </Section>
  );
}

/** Google's Core Web Vitals thresholds (good ≤ first, poor > second). */
const VITAL: Record<string, { label: string; good: number; poor: number; unit: "ms" | "" ; what: string }> = {
  LCP: { label: "Largest paint", good: 2500, poor: 4000, unit: "ms", what: "How long until the main content shows" },
  INP: { label: "Responsiveness", good: 200, poor: 500, unit: "ms", what: "Delay between a tap and the screen reacting" },
  CLS: { label: "Layout shift", good: 0.1, poor: 0.25, unit: "", what: "How much things jump around while loading" },
  FCP: { label: "First paint", good: 1800, poor: 3000, unit: "ms", what: "How long until anything shows" },
  TTFB: { label: "Server response", good: 800, poor: 1800, unit: "ms", what: "Time to the server's first byte" },
};

function Performance({ d }: { d: Data }) {
  const fmtV = (name: string, v: number | null) => (v == null ? "—" : VITAL[name].unit ? (v >= 1000 ? `${fmtDec(v / 1000)} s` : `${Math.round(v)} ms`) : v.toFixed(2));
  return (
    <Section id="performance" title="Performance" intro="Real speed on people's own phones (Core Web Vitals, 75th percentile — what 3 in 4 visits get or better).">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {d.vitals.map((v) => {
          const spec = VITAL[v.name];
          const level = v.p75 == null ? null : v.p75 <= spec.good ? "good" : v.p75 <= spec.poor ? "warning" : "critical";
          return (
            <div key={v.name} className="rounded-[16px] bg-[var(--a-card)] p-4 ring-1 ring-[var(--a-border)]">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <p className="text-[12.5px] text-[var(--a-text-2)]">
                  {spec.label} <span className="text-[11px]">({v.name})</span>
                </p>
                {level && <StatusBadge level={level}>{level === "good" ? "Good" : level === "warning" ? "Needs work" : "Poor"}</StatusBadge>}
              </div>
              <p className="mt-1 text-[24px] font-semibold tracking-[-0.02em]">{fmtV(v.name, v.p75)}</p>
              <p className="text-[11.5px] text-[var(--a-text-2)]">
                p50 {fmtV(v.name, v.p50)} · p95 {fmtV(v.name, v.p95)} · {fmtInt(v.n)} visits
              </p>
              <div className="mt-3">
                {v.n ? (
                  <SegmentedBar
                    parts={[
                      { label: "Good", value: v.good, color: STATUS.good },
                      { label: "Needs work", value: v.ni, color: STATUS.warning },
                      { label: "Poor", value: v.poor, color: STATUS.critical },
                    ]}
                  />
                ) : (
                  <Empty text="No visits measured yet." />
                )}
              </div>
              <p className="mt-2 text-[11px] leading-snug text-[var(--a-text-2)]">{spec.what}.</p>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function System({ d }: { d: Data }) {
  const s = d.system;
  const samples = s.samples;
  const last = samples.at(-1);
  const lagLevel = !last ? null : last.lag < 50 ? "good" : last.lag < 200 ? "warning" : "critical";
  const loadPerCore = s.load[0] / Math.max(1, s.cores);
  const buckets = samples.map((x) => x.at);
  const mk = (key: string, label: string, color: string, values: number[]) => [{ key, label, color, values }];
  return (
    <Section id="system" title="System" intro={`Server health. Release ${s.release} · Node ${s.node}.`}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="App uptime" value={fmtDuration(s.uptime)} foot={`Server up ${fmtDuration(s.hostUptime)}`} />
        <div className="rounded-[16px] bg-[var(--a-card)] p-4 ring-1 ring-[var(--a-border)]">
          <p className="text-[12.5px] text-[var(--a-text-2)]">Server memory</p>
          <p className="mt-1 text-[22px] font-semibold">{fmtBytes(s.memTotal - s.memFree)}</p>
          <p className="mb-2 text-[11.5px] text-[var(--a-text-2)]">
            of {fmtBytes(s.memTotal)} · app {fmtBytes(s.rss)}
          </p>
          <Meter value={s.memTotal - s.memFree} max={s.memTotal} />
        </div>
        <div className="rounded-[16px] bg-[var(--a-card)] p-4 ring-1 ring-[var(--a-border)]">
          <p className="text-[12.5px] text-[var(--a-text-2)]">CPU load</p>
          <p className="mt-1 text-[22px] font-semibold">{fmtPct(loadPerCore)}</p>
          <p className="mb-2 text-[11.5px] text-[var(--a-text-2)]">
            {s.load.map((l) => l.toFixed(2)).join(" · ")} on {s.cores} core{s.cores > 1 ? "s" : ""}
          </p>
          <Meter value={loadPerCore} max={1} />
        </div>
        <div className="rounded-[16px] bg-[var(--a-card)] p-4 ring-1 ring-[var(--a-border)]">
          <p className="text-[12.5px] text-[var(--a-text-2)]">Disk</p>
          {s.disk ? (
            <>
              <p className="mt-1 text-[22px] font-semibold">{fmtBytes(s.disk.total - s.disk.free)}</p>
              <p className="mb-2 text-[11.5px] text-[var(--a-text-2)]">
                of {fmtBytes(s.disk.total)} · database {fmtBytes(s.dbBytes)}
              </p>
              <Meter value={s.disk.total - s.disk.free} max={s.disk.total} />
            </>
          ) : (
            <p className="mt-1 text-[13px]">Database {fmtBytes(s.dbBytes)}</p>
          )}
        </div>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card title="Response delay (event-loop lag, p99)" sub="Last 24 hours, worst in each 5 minutes. Over 200 ms feels slow." right={lagLevel && <StatusBadge level={lagLevel}>{last ? `${Math.round(last.lag)} ms now` : ""}</StatusBadge>}>
          {samples.length > 1 ? (
            <TimeChart height={170} buckets={buckets} step={300_000} fmt={(n) => `${Math.round(n)}`} series={mk("lag", "Lag (ms)", SERIES[3], samples.map((x) => x.lag))} ariaLabel="Event loop lag" />
          ) : (
            <Empty text="Collecting — the first samples appear a few minutes after a deploy." />
          )}
        </Card>
        <Card title="People online" sub="Last 24 hours, most at once in each 5 minutes">
          {samples.length > 1 ? (
            <TimeChart height={170} buckets={buckets} step={300_000} series={mk("on", "Online", SERIES[2], samples.map((x) => x.online))} ariaLabel="People online" />
          ) : (
            <Empty text="Collecting…" />
          )}
        </Card>
        <Card title="App memory" sub="Resident memory of the deChat process, MB">
          {samples.length > 1 ? (
            <TimeChart height={170} buckets={buckets} step={300_000} fmt={(n) => `${Math.round(n)}`} series={mk("rss", "Memory (MB)", SERIES[0], samples.map((x) => x.rss / 1048576))} ariaLabel="App memory" />
          ) : (
            <Empty text="Collecting…" />
          )}
        </Card>
        <Card title="App CPU" sub="Share of one core used by deChat, %">
          {samples.length > 1 ? (
            <TimeChart height={170} buckets={buckets} step={300_000} fmt={(n) => `${Math.round(n)}`} series={mk("cpu", "CPU (%)", SERIES[1], samples.map((x) => x.cpu))} ariaLabel="App CPU" />
          ) : (
            <Empty text="Collecting…" />
          )}
        </Card>
      </div>
    </Section>
  );
}

type PeopleSort = "joined" | "active" | "messages" | "name";

function Th({ k, sort, setSort, children, right }: { k: PeopleSort; sort: PeopleSort; setSort: (k: PeopleSort) => void; children: React.ReactNode; right?: boolean }) {
  return (
    <th className={`pb-2 font-medium ${right ? "text-right" : "text-left"}`} aria-sort={sort === k ? "descending" : "none"}>
      <button onClick={() => setSort(k)} className={`hover:text-[var(--a-text)] ${sort === k ? "text-[var(--a-text)]" : ""}`}>
        {children}
        {sort === k ? <ArrowDown className="ml-0.5 inline h-3 w-3 -translate-y-px" /> : null}
      </button>
    </th>
  );
}

function People({ d, now }: { d: Data; now: number }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<PeopleSort>("joined");
  const [limit, setLimit] = useState(25);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = d.people.filter((p) => !s || p.name.toLowerCase().includes(s) || p.username.toLowerCase().includes(s));
    return list.sort((a, b) =>
      sort === "joined" ? b.createdAt - a.createdAt : sort === "active" ? (b.lastActive ?? 0) - (a.lastActive ?? 0) : sort === "messages" ? b.messages - a.messages : a.name.localeCompare(b.name),
    );
  }, [d.people, q, sort]);
  return (
    <Section id="people" title="People" intro="The newest 200 accounts. No message content is ever shown — chats are end-to-end encrypted.">
      <Card
        title="Accounts"
        right={
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name or username"
            className="w-48 rounded-[8px] bg-[var(--a-raised)] px-2.5 py-1.5 text-[12.5px] ring-1 ring-[var(--a-border)] placeholder:text-[var(--a-text-2)] focus:outline-none focus:ring-[var(--a-axis)]"
          />
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead className="text-[11.5px] text-[var(--a-text-2)]">
              <tr>
                <Th sort={sort} setSort={setSort} k="name">Person</Th>
                <Th sort={sort} setSort={setSort} k="joined">Joined</Th>
                <th className="pb-2 text-left font-medium">Sign-up</th>
                <th className="pb-2 text-left font-medium">Device</th>
                <Th sort={sort} setSort={setSort} k="active">Last active</Th>
                <Th sort={sort} setSort={setSort} k="messages" right>
                  Messages
                </Th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((p) => (
                <tr key={p.id} className="border-t border-[var(--a-border)]">
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2.5">
                      <span className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element -- small authed avatar */}
                        {p.avatar ? <img src={`/api/avatars/${p.id}?v=${p.avatar}`} alt="" className="h-7 w-7 rounded-full object-cover" /> : <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--a-raised)] text-[11px] font-semibold">{p.name.slice(0, 1).toUpperCase()}</span>}
                        {p.online && <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--a-card)]" style={{ background: STATUS.good }} title="Online" />}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[var(--a-text)]">{p.name}</p>
                        <p className="truncate text-[11.5px] text-[var(--a-text-2)]">@{p.username}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-[12.5px] text-[var(--a-text-2)]" title={fmtWhen(p.createdAt)}>
                    {fmtAgo(p.createdAt, now)}
                  </td>
                  <td className="py-2 pr-3 text-[12.5px]">
                    {p.method}
                    {p.phoneVerified && <span className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] text-[var(--a-text-2)]">· phone <Check className="h-3 w-3" /></span>}
                  </td>
                  <td className="py-2 pr-3 text-[12.5px] text-[var(--a-text-2)]">{DEVICE_LABEL[p.device] ?? p.device}</td>
                  <td className="py-2 pr-3 text-[12.5px]">{p.online ? <StatusBadge level="good">Online</StatusBadge> : fmtAgo(p.lastActive, now)}</td>
                  <td className="py-2 text-right tabular-nums">{fmtInt(p.messages)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length > limit && (
          <button onClick={() => setLimit((l) => l + 50)} className="mt-3 w-full rounded-[10px] py-2 text-[12.5px] text-[var(--a-text-2)] ring-1 ring-[var(--a-border)] hover:text-[var(--a-text)]">
            Show more ({rows.length - limit} more)
          </button>
        )}
        {!rows.length && <Empty text="No one matches." />}
      </Card>
    </Section>
  );
}
