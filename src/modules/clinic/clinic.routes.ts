import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createClinicControllers } from "./clinic.controller.js";
import type { ClinicServiceDependencies } from "./clinic.service.js";

export interface ClinicRouterOptions extends ClinicServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createClinicRouter(options: ClinicRouterOptions = {}): Router {
  const router = Router();
  const controllers = createClinicControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  // Public read routes (active clinics only).
  router.get("/", controllers.list);
  router.get("/:id", controllers.getById);

  // Admin-only mutation routes.
  router.post("/", authenticate, authorize("admin"), controllers.create);
  router.patch("/:id", authenticate, authorize("admin"), controllers.update);
  router.delete("/:id", authenticate, authorize("admin"), controllers.remove);

  return router;
}

export const clinicRouter: Router = createClinicRouter();
