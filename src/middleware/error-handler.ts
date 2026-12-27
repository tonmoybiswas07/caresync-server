import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { ApiError } from "../utils/api-error.js";
import { sendError, type ApiErrorDetail } from "../utils/api-response.js";

interface NormalizedError {
  statusCode: number;
  message: string;
  errors: ApiErrorDetail[];
  stack?: string;
}

const MONGO_DUPLICATE_KEY_ERROR_CODE = 11000;
const MONGO_DOCUMENT_VALIDATION_ERROR_CODE = 121;

function isBodyParserError(error: unknown): error is { status: number; type: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number" &&
    "type" in error &&
    typeof error.type === "string"
  );
}

function isModelValidationError(
  error: unknown,
): error is Error & { code: string; field?: string } {
  return (
    error instanceof Error &&
    (error.name.endsWith("ValidationError") || error.name === "DoctorClinicError") &&
    "code" in error &&
    typeof error.code === "string"
  );
}

function isBsonError(error: unknown): error is Error {
  return error instanceof Error && error.name === "BSONError";
}

function hasMongoErrorCode(error: unknown, code: number): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "number" &&
    error.code === code
  );
}

function normalizeError(error: unknown): NormalizedError {
  if (error instanceof ApiError) {
    return {
      statusCode: error.statusCode,
      message: error.message,
      errors: error.errors,
      stack: error.stack,
    };
  }

  if (isModelValidationError(error)) {
    const statusCode = error.code.endsWith("_ALREADY_EXISTS") ? 409 : 400;
    const field =
      "field" in error && typeof error.field === "string" ? error.field : undefined;
    const detail: ApiErrorDetail = {
      ...(field ? { field } : {}),
      code: error.code,
      message: error.message,
    };
    return {
      statusCode,
      message: error.message,
      errors: [detail],
      stack: error.stack,
    };
  }

  if (isBsonError(error)) {
    return {
      statusCode: 400,
      message: "Invalid identifier format",
      errors: [{ code: "INVALID_OBJECT_ID", message: "Invalid identifier format" }],
      stack: error.stack,
    };
  }

  if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
    return {
      statusCode: 409,
      message: "A record with this unique value already exists",
      errors: [
        {
          code: "DUPLICATE_KEY",
          message: "A record with this unique value already exists",
        },
      ],
      stack: error instanceof Error ? error.stack : undefined,
    };
  }

  if (hasMongoErrorCode(error, MONGO_DOCUMENT_VALIDATION_ERROR_CODE)) {
    return {
      statusCode: 400,
      message: "Document failed validation",
      errors: [{ code: "VALIDATION_ERROR", message: "Document failed validation" }],
      stack: error instanceof Error ? error.stack : undefined,
    };
  }

  // Body parser errors (malformed JSON, payload too large, ...) carry a status and type.
  if (isBodyParserError(error) && error.status >= 400 && error.status < 500) {
    const isMalformedJson = error.status === 400 && error.type === "entity.parse.failed";
    const isPayloadTooLarge = error.status === 413;
    const message = isMalformedJson
      ? "Invalid JSON in request body"
      : isPayloadTooLarge
        ? "Request payload is too large"
        : "Invalid request";

    return {
      statusCode: error.status,
      message,
      errors: [{ code: isMalformedJson ? "INVALID_JSON" : "INVALID_REQUEST", message }],
      stack: error instanceof Error ? error.stack : undefined,
    };
  }

  return {
    statusCode: 500,
    message: "Internal server error",
    errors: [],
    stack: error instanceof Error ? error.stack : undefined,
  };
}

export function errorHandler(
  error: unknown,
  _request: Request,
  response: Response,
  next: NextFunction,
): void {
  if (response.headersSent) {
    next(error);
    return;
  }

  const normalized = normalizeError(error);

  if (normalized.statusCode >= 500) {
    const summary = error instanceof Error ? error.message : "Unknown error";
    console.error(`[error] ${normalized.statusCode}: ${summary}`);
  }

  sendError(response, {
    statusCode: normalized.statusCode,
    message: normalized.message,
    errors: normalized.errors,
    stack: !env.isProduction ? normalized.stack : undefined,
  });
}
