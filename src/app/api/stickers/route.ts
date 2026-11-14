import { error, json, withUser } from "@/server/http";
import { createSticker, myStickers, StickerError } from "@/server/stickers";
import { BUILTIN_STICKERS, builtinSticker } from "@/lib/types";

/** The default pack plus my own stickers and GIFs. */
export async function GET() {
  return withUser((user) => json({ builtin: BUILTIN_STICKERS.map(builtinSticker), ...myStickers(user.id) }));
}

/** Upload a new sticker or GIF. Body: the image bytes. ?kind=sticker|gif&w=&h= */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind") === "gif" ? "gif" : "sticker";
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) return error("Nothing uploaded", 400);
    try {
      const sticker = await createSticker(user.id, kind, bytes, Number(url.searchParams.get("w")), Number(url.searchParams.get("h")));
      return json({ sticker }, 201);
    } catch (e) {
      if (e instanceof StickerError) return error(e.message, e.status);
      throw e;
    }
  });
}
