import type { ApiErrorDetail } from "./api-response.js";

export interface ApiErrorOptions extends ErrorOptions {
  errors?: ApiErrorDetail[];
}

/**
 * Operational HTTP error used across CareSync routes, controllers, services,
 * and middleware so the global error handler emits a consistent response.
 */
export class ApiError extends Error {
  readonly statusCode: number;
  readonly errors: ApiErrorDetail[];

  constructor(statusCode: number, message: string, options?: ApiErrorOptions) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.errors = options?.errors ? [...options.errors] : [];
  }

  static badRequest(message = "Bad request", errors: ApiErrorDetail[] = []): ApiError {
    return new ApiError(400, message, { errors });
  }

  static unauthorized(message = "Authentication required", errors: ApiErrorDetail[] = []): ApiError {
    return new ApiError(401, message, { errors });
  }

  static forbidden(message = "Forbidden", errors: ApiErrorDetail[] = []): ApiError {
    return new ApiError(403, message, { errors });
  }

  static notFound(message = "Resource not found", errors: ApiErrorDetail[] = []): ApiError {
    return new ApiError(404, message, { errors });
  }

  static conflict(message = "Resource conflict", errors: ApiErrorDetail[] = []): ApiError {
    return new ApiError(409, message, { errors });
  }

  static internal(message = "Internal server error", errors: ApiErrorDetail[] = []): ApiError {
    return new ApiError(500, message, { errors });
  }
}
