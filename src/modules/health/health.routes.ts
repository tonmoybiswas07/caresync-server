import { Router } from "express";
import { getHealth, getHealthV1 } from "./health.controller.js";

export const healthRouter: Router = Router();
healthRouter.get("/", getHealth);

export const healthV1Router: Router = Router();
healthV1Router.get("/", getHealthV1);
