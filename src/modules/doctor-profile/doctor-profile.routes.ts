import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createDoctorProfileControllers } from "./doctor-profile.controller.js";
import type { DoctorProfileServiceDependencies } from "./doctor-profile.service.js";

export interface DoctorProfileRouterOptions extends DoctorProfileServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createDoctorProfileRouter(
  options: DoctorProfileRouterOptions = {},
): Router {
  const router = Router();
  const controllers = createDoctorProfileControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  // Operator self-service routes must precede /:id so "me" is never parsed as an ObjectId.
  router.post("/me", authenticate, authorize("operator"), controllers.createMine);
  router.get("/me", authenticate, authorize("operator"), controllers.getMine);
  router.patch("/me", authenticate, authorize("operator"), controllers.updateMine);
  router.patch(
    "/me/availability",
    authenticate,
    authorize("operator"),
    controllers.updateMyAvailabilityHandler,
  );
  router.post(
    "/me/submit-verification",
    authenticate,
    authorize("operator"),
    controllers.submitVerification,
  );

  // Admin-only doctor profile management routes.
  router.get("/", authenticate, authorize("admin"), controllers.listAll);
  router.get("/:id", authenticate, authorize("admin"), controllers.getById);
  router.patch("/:id/verification", authenticate, authorize("admin"), controllers.verifyById);
  router.patch(
    "/:id/availability",
    authenticate,
    authorize("admin"),
    controllers.updateAvailabilityById,
  );

  return router;
}

export const doctorProfileRouter: Router = createDoctorProfileRouter();
