import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createSlotControllers } from "./slot.controller.js";
import type { SlotServiceDependencies } from "./slot.service.js";

export interface SlotRouterOptions extends SlotServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createSlotRouter(options: SlotRouterOptions = {}): Router {
  const router = Router();
  const controllers = createSlotControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  // Operator-only management routes (/me must precede /:id).
  router.post("/", authenticate, authorize("operator"), controllers.create);
  router.get("/me", authenticate, authorize("operator"), controllers.listMine);
  router.patch("/:id", authenticate, authorize("operator"), controllers.update);
  router.delete("/:id", authenticate, authorize("operator"), controllers.remove);

  // Public slot details route (available slots of approved active doctors only).
  router.get("/:id", controllers.getPublicById);

  return router;
}

export const slotRouter: Router = createSlotRouter();
