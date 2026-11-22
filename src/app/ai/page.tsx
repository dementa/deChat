import type { Metadata } from "next";
import { Assistant } from "@/components/assistant";

export const metadata: Metadata = { title: "deChat AI" };

/** deChat AI assistant (signed-in only, via proxy.ts). */
export default function AiPage() {
  return <Assistant />;
}
