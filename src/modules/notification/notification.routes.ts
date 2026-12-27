import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createNotificationControllers } from "./notification.controller.js";
import type { NotificationServiceDependencies } from "./notification.service.js";

export interface NotificationRouterOptions extends NotificationServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createNotificationRouter(
  options: NotificationRouterOptions = {},
): Router {
  const router = Router();
  const controllers = createNotificationControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  // Named paths must precede /:id.
  router.get("/me", authenticate, controllers.listMine);
  router.get("/unread-count", authenticate, controllers.unreadCount);
  router.patch("/read-all", authenticate, controllers.markAllRead);
  router.post("/system", authenticate, authorize("admin"), controllers.createSystem);

  router.get("/:id", authenticate, controllers.getById);
  router.patch("/:id/read", authenticate, controllers.markRead);
  router.patch("/:id/unread", authenticate, controllers.markUnread);
  router.delete("/:id", authenticate, controllers.remove);

  return router;
}

export const notificationRouter: Router = createNotificationRouter();
