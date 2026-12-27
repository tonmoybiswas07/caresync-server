import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createPrescriptionControllers } from "./prescription.controller.js";
import type { PrescriptionServiceDependencies } from "./prescription.service.js";

export interface PrescriptionRouterOptions extends PrescriptionServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createPrescriptionRouter(
  options: PrescriptionRouterOptions = {},
): Router {
  const router = Router();
  const controllers = createPrescriptionControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  router.post("/", authenticate, authorize("operator"), controllers.create);
  router.get("/me", authenticate, authorize("patient"), controllers.listMine);
  router.get("/doctor/me", authenticate, authorize("operator"), controllers.listDoctorMine);
  router.get(
    "/:id",
    authenticate,
    authorize("patient", "operator", "admin"),
    controllers.getById,
  );
  router.patch("/:id", authenticate, authorize("operator"), controllers.update);

  return router;
}

export const prescriptionRouter: Router = createPrescriptionRouter();
