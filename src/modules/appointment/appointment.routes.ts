import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createAppointmentControllers } from "./appointment.controller.js";
import type { AppointmentServiceDependencies } from "./appointment.service.js";

export interface AppointmentRouterOptions extends AppointmentServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createAppointmentRouter(
  options: AppointmentRouterOptions = {},
): Router {
  const router = Router();
  const controllers = createAppointmentControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  // Specific paths must precede /:id so "me" and "doctor" are never parsed as ObjectIds.
  router.post("/", authenticate, authorize("patient"), controllers.book);
  router.get("/me", authenticate, authorize("patient"), controllers.listMine);
  router.get("/doctor/me", authenticate, authorize("operator"), controllers.listDoctorMine);

  router.get(
    "/:id",
    authenticate,
    authorize("patient", "operator", "admin"),
    controllers.getById,
  );
  router.patch(
    "/:id/cancel",
    authenticate,
    authorize("patient", "operator", "admin"),
    controllers.cancel,
  );
  router.patch(
    "/:id/status",
    authenticate,
    authorize("operator", "admin"),
    controllers.updateStatus,
  );

  return router;
}

export const appointmentRouter: Router = createAppointmentRouter();
