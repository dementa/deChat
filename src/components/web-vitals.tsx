"use client";

import { useReportWebVitals } from "next/web-vitals";
import { report, routeOf } from "@/lib/telemetry";

/** Real-user page speed (Core Web Vitals) → the admin dashboard. */
export function WebVitals() {
  useReportWebVitals((m) => {
    if (!["LCP", "INP", "CLS", "FCP", "TTFB"].includes(m.name)) return;
    report({ t: "vital", name: m.name, value: m.value, rating: m.rating, route: routeOf() });
  });
  return null;
}
