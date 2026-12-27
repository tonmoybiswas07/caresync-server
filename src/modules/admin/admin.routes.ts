import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createAdminControllers } from "./admin.controller.js";
import type { AdminServiceDependencies } from "./admin.service.js";

export interface AdminRouterOptions extends AdminServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createAdminRouter(options: AdminRouterOptions = {}): Router {
  const router = Router();
  const controllers = createAdminControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  router.use(authenticate, authorize("admin"));

  router.get("/dashboard", controllers.dashboard);
  router.get("/operators", controllers.listAllOperators);
  router.get("/operators/:id", controllers.getOperator);
  router.patch("/operators/:id/status", controllers.patchOperatorStatus);
  router.get("/doctor-verifications", controllers.listVerifications);

  return router;
}

export const adminRouter: Router = createAdminRouter();
