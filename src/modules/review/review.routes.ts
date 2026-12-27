import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createReviewControllers } from "./review.controller.js";
import type { ReviewServiceDependencies } from "./review.service.js";

export interface ReviewRouterOptions extends ReviewServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createReviewRouter(options: ReviewRouterOptions = {}): Router {
  const router = Router();
  const controllers = createReviewControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  router.post("/", authenticate, authorize("patient"), controllers.create);
  router.get("/me", authenticate, authorize("patient"), controllers.listMine);
  router.get("/doctor/:doctorId", controllers.listPublicByDoctor);
  router.patch("/:id", authenticate, authorize("patient"), controllers.update);
  router.delete("/:id", authenticate, authorize("patient", "admin"), controllers.remove);

  return router;
}

export const reviewRouter: Router = createReviewRouter();
