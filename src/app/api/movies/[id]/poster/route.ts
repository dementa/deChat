import { pictureRoutes } from "@/server/movie-pictures";

/** The uploaded portrait poster. See src/server/movie-pictures.ts. */
export const { GET, PUT, DELETE } = pictureRoutes("poster");
