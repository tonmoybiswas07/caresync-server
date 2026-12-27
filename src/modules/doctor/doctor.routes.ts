import { Router } from "express";
import { createSlotControllers } from "../slot/slot.controller.js";
import type { SlotServiceDependencies } from "../slot/slot.service.js";
import { createDoctorControllers } from "./doctor.controller.js";
import type { DoctorSearchServiceDependencies } from "./doctor.service.js";

export type DoctorRouterOptions = DoctorSearchServiceDependencies & SlotServiceDependencies;

export function createDoctorRouter(deps: DoctorRouterOptions = {}): Router {
  const router = Router();
  const doctorControllers = createDoctorControllers(deps);
  const slotControllers = createSlotControllers(deps);

  router.get("/", doctorControllers.list);
  router.get("/:doctorId/slots", slotControllers.listPublicByDoctor);
  router.get("/:id", doctorControllers.getById);

  return router;
}

export const doctorRouter: Router = createDoctorRouter();
