/** Which build the server is running (the app reloads itself when it's behind). */
export async function GET() {
  return Response.json({ build: process.env.NEXT_PUBLIC_BUILD ?? "dev" }, { headers: { "Cache-Control": "no-store" } });
}
