import type { NextRequest } from "next/server";
import { searchPeople } from "@/server/circle";
import { json, withUser } from "@/server/http";

export async function GET(req: NextRequest) {
  return withUser((user) => {
    const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 40);
    const country = (req.nextUrl.searchParams.get("country") ?? "").replace(/\D/g, "").slice(0, 4);
    return json({ users: searchPeople(user.id, q, country) });
  });
}
