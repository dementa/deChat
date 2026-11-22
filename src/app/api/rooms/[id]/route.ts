import { error, json, readJson, withUser } from "@/server/http";
import { pushTo } from "@/server/push";
import { addToRoom, leaveRoom, renameRoom, RoomError } from "@/server/rooms";

type Ctx = RouteContext<"/api/rooms/[id]">;

const guard = async (fn: () => Promise<Response> | Response) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof RoomError) return error(e.message, e.status);
    throw e;
  }
};

/** Body: { name } to rename, or { add: userId[] } to invite more people from my circle. */
export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    const body = await readJson(req);
    return guard(() => {
      if (body.add !== undefined) {
        const { room, added } = addToRoom(user.id, id, body.add);
        if (added.length)
          pushTo(added, () => ({
            title: room.name,
            body: `${user.name} added you to the group`,
            url: `/c/${id}`,
            tag: `room-${id}`,
          }));
        return json({ room });
      }
      return json({ room: renameRoom(user.id, id, body.name) });
    });
  });
}

/** Leave the room (the last one out closes it). */
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser((user) =>
    guard(async () => {
      await leaveRoom(user.id, id);
      return new Response(null, { status: 204 });
    }),
  );
}
