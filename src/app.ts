import cors, { type CorsOptions } from "cors";
import express, { type Express } from "express";
import { corsOptions as defaultCorsOptions } from "./config/cors.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFoundHandler } from "./middleware/not-found-handler.js";
import { apiRouter, apiV1Router } from "./routes/index.js";

export interface CreateAppOptions {
  corsOptions?: CorsOptions;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();

  app.disable("x-powered-by");

  app.use(cors(options.corsOptions ?? defaultCorsOptions));
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));

  app.use("/api/v1", apiV1Router);
  // Preserves legacy GET /api/health for existing client link and monitors.
  app.use("/api", apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
