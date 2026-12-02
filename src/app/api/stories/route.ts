import { error, json, readJson, withUser } from "@/server/http";
import { createMediaStory, createTextStory, isDechatAdmin, storyFeed, StoryError } from "@/server/stories";

/** Stories I can see, grouped by person. `admin`: I may post as deChat. */
export async function GET() {
  return withUser((user) => json({ groups: storyFeed(user), admin: isDechatAdmin(user) }));
}

/**
 * Post a story.
 *  - Text status: JSON { text, bg, audience, people, official }
 *  - Photo/video: the raw bytes, with ?audience=&people=a,b&caption=&w=&h=&d=&official=1
 */
export async function POST(req: Request) {
  return withUser(async (user) => {
    try {
      const isJson = (req.headers.get("content-type") ?? "").startsWith("application/json");
      const id = isJson ? createTextStory(user, await readJson(req)) : await createMediaStory(user, req);
      return json({ id }, 201);
    } catch (e) {
      if (e instanceof StoryError) return error(e.message, e.status);
      throw e;
    }
  });
}
