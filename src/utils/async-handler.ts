import type { NextFunction, Request, RequestHandler, Response } from "express";

type AsyncRouteHandler = (
  request: Request,
  response: Response,
  next: NextFunction,
) => Promise<unknown>;

/**
 * Wraps an async Express handler and forwards rejected promises to `next()`.
 * Express 5 already catches async rejections, and this helper also guarantees
 * consistent forwarding for any middleware or handler composed programmatically.
 */
export function asyncHandler(handler: AsyncRouteHandler): RequestHandler {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}
