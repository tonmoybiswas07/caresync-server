import type { Response } from "express";

export interface ApiErrorDetail {
  field?: string;
  code?: string;
  message: string;
}

export interface ApiSuccessResponse<TData = unknown, TMeta = Record<string, unknown> | null> {
  success: true;
  message: string;
  data: TData;
  meta: TMeta;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  errors: ApiErrorDetail[];
  stack?: string;
}

export interface SendSuccessOptions<TData, TMeta = Record<string, unknown> | null> {
  statusCode?: number;
  message?: string;
  data: TData;
  meta?: TMeta;
}

export interface SendErrorOptions {
  statusCode: number;
  message: string;
  errors?: ApiErrorDetail[];
  stack?: string;
}

/**
 * Sends a standardized JSON success response using the CareSync API v1 envelope.
 */
export function sendSuccess<TData, TMeta = Record<string, unknown> | null>(
  response: Response,
  options: SendSuccessOptions<TData, TMeta>,
): Response<ApiSuccessResponse<TData, TMeta | null>> {
  const statusCode = options.statusCode ?? 200;
  const body: ApiSuccessResponse<TData, TMeta | null> = {
    success: true,
    message: options.message ?? "Request successful",
    data: options.data,
    meta: options.meta ?? null,
  };

  return response.status(statusCode).json(body);
}

/**
 * Sends a standardized JSON error response using the CareSync API v1 envelope.
 * Callers must pass `stack` only outside production.
 */
export function sendError(
  response: Response,
  options: SendErrorOptions,
): Response<ApiErrorResponse> {
  const body: ApiErrorResponse = {
    success: false,
    message: options.message,
    errors: options.errors ?? [],
  };

  if (options.stack) {
    body.stack = options.stack;
  }

  return response.status(options.statusCode).json(body);
}
