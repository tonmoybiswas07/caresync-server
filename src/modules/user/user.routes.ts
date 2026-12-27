import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createUserControllers } from "./user.controller.js";
import type { UserServiceDependencies } from "./user.service.js";

export interface UserRouterOptions extends UserServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createUserRouter(options: UserRouterOptions = {}): Router {
  const router = Router();
  const controllers = createUserControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  // Self-service routes must precede /:id so "me" is never parsed as an ObjectId.
  router.get("/me", authenticate, controllers.getMe);
  router.patch("/me", authenticate, controllers.patchMe);
  router.patch("/me/password", authenticate, controllers.patchMyPassword);
  router.patch("/me/avatar", authenticate, controllers.patchMyAvatar);

  // Admin-only user management routes.
  router.get("/", authenticate, authorize("admin"), controllers.getAllUsers);
  router.get("/:id", authenticate, authorize("admin"), controllers.getUserById);
  router.patch("/:id/status", authenticate, authorize("admin"), controllers.patchUserStatus);
  router.patch("/:id/deactivate", authenticate, authorize("admin"), controllers.deactivateUserById);

  return router;
}

export const userRouter: Router = createUserRouter();
