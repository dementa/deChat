import { pictureRoutes } from "@/server/movie-pictures";

/** The uploaded landscape picture (wide cards, the desktop hero). See src/server/movie-pictures.ts. */
export const { GET, PUT, DELETE } = pictureRoutes("backdrop");
