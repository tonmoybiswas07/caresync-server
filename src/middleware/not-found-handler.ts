import type { NextFunction, Request, Response } from "express";
import { ApiError } from "../utils/api-error.js";

export function notFoundHandler(request: Request, _response: Response, next: NextFunction): void {
  next(ApiError.notFound(`Route not found: ${request.method} ${request.originalUrl}`));
}
