import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate, authorize } from "../../middleware/auth.js";
import { createPaymentControllers } from "./payment.controller.js";
import type { PaymentServiceDependencies } from "./payment.service.js";

export interface PaymentRouterOptions extends PaymentServiceDependencies {
  authenticateMiddleware?: RequestHandler;
}

export function createPaymentRouter(options: PaymentRouterOptions = {}): Router {
  const router = Router();
  const controllers = createPaymentControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;

  // Patient initiation & history (/me must precede /:id).
  router.post("/initiate", authenticate, authorize("patient"), controllers.initiate);
  router.get("/me", authenticate, authorize("patient"), controllers.listMine);

  // Public SSLCommerz Sandbox callbacks & IPN (verified server-to-server via Order Validation API).
  router.post("/success", controllers.successCallback);
  router.post("/fail", controllers.failCallback);
  router.post("/cancel", controllers.cancelCallback);
  router.post("/ipn", controllers.ipnCallback);

  router.get("/:id", authenticate, authorize("patient", "admin"), controllers.getById);

  return router;
}

export const paymentRouter: Router = createPaymentRouter();
