import { ApiError, type ApiErrorOptions } from "../utils/api-error.js";

/**
 * Backward-compatible alias extending ApiError for existing imports.
 */
export class AppError extends ApiError {
  constructor(statusCode: number, message: string, options?: ApiErrorOptions) {
    super(statusCode, message, options);
    this.name = "AppError";
  }
}
