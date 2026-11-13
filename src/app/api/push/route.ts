import { error, json, readJson, withUser } from "@/server/http";
import { removeSubscription, saveSubscription, vapidPublicKey } from "@/server/push";

/** The public key browsers need to subscribe. */
export async function GET() {
  return withUser(() => json({ publicKey: vapidPublicKey }));
}

/** Save this device's push subscription. */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const { subscription } = await readJson(req);
    const sub = subscription as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;
    if (
      typeof sub?.endpoint !== "string" ||
      !/^https:\/\//.test(sub.endpoint) ||
      sub.endpoint.length > 1000 ||
      typeof sub.keys?.p256dh !== "string" ||
      typeof sub.keys?.auth !== "string"
    ) {
      return error("Invalid subscription", 400);
    }
    saveSubscription(user.id, { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
    return json({ ok: true }, 201);
  });
}

/** Stop notifications on this device (e.g. on log out). */
export async function DELETE(req: Request) {
  return withUser(async (user) => {
    const { endpoint } = await readJson(req);
    if (typeof endpoint === "string") removeSubscription(user.id, endpoint);
    return new Response(null, { status: 204 });
  });
}
