"use client";

export type Tick = "sending" | "sent" | "delivered" | "read";

/** ✓ / ✓✓ / blue ✓✓, or a little clock while sending. */
export function Ticks({ tick, className = "" }: { tick?: Tick; className?: string }) {
  if (!tick) return null;
  if (tick === "sending")
    return (
      <svg viewBox="0 0 16 16" className={`inline-block h-3 w-3 text-white/60 ${className}`} fill="none" stroke="currentColor" strokeWidth={1.6} aria-label="Sending">
        <circle cx="8" cy="8" r="6" />
        <path d="M8 4.8V8l2 1.4" strokeLinecap="round" />
      </svg>
    );
  const read = tick === "read";
  return (
    <svg
      viewBox="0 0 18 12"
      className={`inline-block h-[11px] w-[16px] ${read ? "text-[#53bdeb]" : "text-white/60"} ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-label={read ? "Read" : tick === "delivered" ? "Delivered" : "Sent"}
    >
      {tick === "sent" ? (
        <path d="M3.5 6.5l3 3 6-7" />
      ) : (
        <>
          <path d="M1.5 6.5l3 3 6-7" />
          <path d="M7.5 9.5l6-7" />
        </>
      )}
    </svg>
  );
}
