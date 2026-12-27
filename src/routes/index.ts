import { Router } from "express";
import { authRouter } from "../modules/auth/auth.routes.js";
import { doctorProfileRouter } from "../modules/doctor-profile/doctor-profile.routes.js";
import { healthRouter, healthV1Router } from "../modules/health/health.routes.js";
import { userRouter } from "../modules/user/user.routes.js";

/** Primary versioned API router mounted at /api/v1. */
export const apiV1Router: Router = Router();
apiV1Router.use("/health", healthV1Router);
apiV1Router.use("/auth", authRouter);
apiV1Router.use("/users", userRouter);
apiV1Router.use("/doctor-profiles", doctorProfileRouter);

/** Legacy router mounted at /api to preserve existing GET /api/health consumers. */
export const apiRouter: Router = Router();
apiRouter.use("/health", healthRouter);
