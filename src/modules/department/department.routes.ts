import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createDepartmentControllers } from "./department.controller.js";
import type { DepartmentServiceDependencies } from "./department.service.js";

export interface DepartmentRouterOptions extends DepartmentServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createDepartmentRouter(
  options: DepartmentRouterOptions = {},
): Router {
  const router = Router();
  const controllers = createDepartmentControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  // Public read routes (active departments only).
  router.get("/", controllers.list);
  router.get("/:id", controllers.getById);

  // Admin-only mutation routes.
  router.post("/", authenticate, authorize("admin"), controllers.create);
  router.patch("/:id", authenticate, authorize("admin"), controllers.update);
  router.delete("/:id", authenticate, authorize("admin"), controllers.remove);

  return router;
}

export const departmentRouter: Router = createDepartmentRouter();
