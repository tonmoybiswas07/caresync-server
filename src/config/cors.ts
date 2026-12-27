import type { CorsOptions } from "cors";
import { AppError } from "../errors/app-error.js";
import { env } from "./env.js";

export const corsOptions: CorsOptions = {
  origin(origin, callback) {
    // Requests without an Origin header (curl, server-to-server, same-origin) are allowed.
    if (!origin || env.corsOrigins.includes(origin)) {
      callback(null, true);
      return;
    }

    callback(new AppError(403, "Origin is not allowed by CORS"));
  },
};
