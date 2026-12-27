import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { AppError } from "../errors/app-error.js";

interface NormalizedError {
  statusCode: number;
  message: string;
  stack?: string;
}

interface ErrorBody {
  success: false;
  error: {
    statusCode: number;
    message: string;
    stack?: string;
  };
}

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

function normalizeError(error: unknown): NormalizedError {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      message: error.message,
      stack: error.stack,
    };
  }

  // Body parser errors (malformed JSON, payload too large, ...) carry a status and type.
  if (isBodyParserError(error) && error.status >= 400 && error.status < 500) {
    const isMalformedJson = error.status === 400 && error.type === "entity.parse.failed";

    return {
      statusCode: error.status,
      message: isMalformedJson ? "Invalid JSON in request body" : "Invalid request",
      stack: error instanceof Error ? error.stack : undefined,
    };
  }

  return {
    statusCode: 500,
    message: "Internal server error",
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
    console.error("[error]", error);
  }

  const body: ErrorBody = {
    success: false,
    error: {
      statusCode: normalized.statusCode,
      message: normalized.message,
    },
  };

  if (!env.isProduction && normalized.stack) {
    body.error.stack = normalized.stack;
  }

  response.status(normalized.statusCode).json(body);
}
