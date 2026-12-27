import { Router, type RequestHandler } from "express";
import { authenticate as defaultAuthenticate } from "../../middleware/auth.js";
import {
  authLoginRateLimiter,
  authRegisterRateLimiter,
} from "../../middleware/rate-limit.js";
import { createAuthControllers } from "./auth.controller.js";
import type { AuthServiceDependencies } from "./auth.service.js";

export interface AuthRouterOptions extends AuthServiceDependencies {
  authenticateMiddleware?: RequestHandler;
  registerRateLimiter?: RequestHandler;
  loginRateLimiter?: RequestHandler;
}

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const router = Router();
  const controllers = createAuthControllers(options);
  const authenticate = options.authenticateMiddleware ?? defaultAuthenticate;
  const registerLimiter = options.registerRateLimiter ?? authRegisterRateLimiter;
  const loginLimiter = options.loginRateLimiter ?? authLoginRateLimiter;

  router.post("/register", registerLimiter, controllers.register);
  router.post("/login", loginLimiter, controllers.login);
  router.get("/me", authenticate, controllers.me);
  router.post("/logout", authenticate, controllers.logout);

  return router;
}

export const authRouter: Router = createAuthRouter();
