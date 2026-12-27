import { Router } from "express";
import { authRouter } from "../modules/auth/auth.routes.js";
import { healthRouter, healthV1Router } from "../modules/health/health.routes.js";

/** Primary versioned API router mounted at /api/v1. */
export const apiV1Router: Router = Router();
apiV1Router.use("/health", healthV1Router);
apiV1Router.use("/auth", authRouter);

/** Legacy router mounted at /api to preserve existing GET /api/health consumers. */
export const apiRouter: Router = Router();
apiRouter.use("/health", healthRouter);
