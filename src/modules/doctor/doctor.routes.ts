import { Router } from "express";
import { createDoctorControllers } from "./doctor.controller.js";
import type { DoctorSearchServiceDependencies } from "./doctor.service.js";

export function createDoctorRouter(deps: DoctorSearchServiceDependencies = {}): Router {
  const router = Router();
  const controllers = createDoctorControllers(deps);

  router.get("/", controllers.list);
  router.get("/:id", controllers.getById);

  return router;
}

export const doctorRouter: Router = createDoctorRouter();
