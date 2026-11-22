import { error, json, readJson, withUser } from "@/server/http";
import { pushTo } from "@/server/push";
import { createRoom, listRooms, RoomError } from "@/server/rooms";

/** My group Duet rooms. */
export async function GET() {
  return withUser((user) => json({ rooms: listRooms(user.id) }));
}

/** Body: { name, members: userId[] } (people from my circle). */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const body = await readJson(req);
    try {
      const room = createRoom(user.id, body.name, body.members);
      const others = room.members.filter((u) => u.id !== user.id).map((u) => u.id);
      pushTo(others, () => ({ title: room.name, body: `${user.name} added you to the group`, url: `/c/${room.id}`, tag: `room-${room.id}` }));
      return json({ room }, 201);
    } catch (e) {
      if (e instanceof RoomError) return error(e.message, e.status);
      throw e;
    }
  });
}
