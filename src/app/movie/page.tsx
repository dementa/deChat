import type { Metadata } from "next";
import { Movies } from "@/components/movies";

export const metadata: Metadata = { title: "Movies · deChat" };

/** deChat's own movie library (signed-in only, via proxy.ts). */
export default function MoviePage() {
  return <Movies />;
}
