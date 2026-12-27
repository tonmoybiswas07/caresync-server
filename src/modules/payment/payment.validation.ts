import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const TRANSACTION_ID_MAX_LENGTH = 30;
const VAL_ID_MAX_LENGTH = 128;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const INITIATE_ALLOWED_KEYS = new Set(["appointmentId"]);

export interface InitiatePaymentInput {
  appointmentId: ObjectId;
}

export interface SslCommerzCallbackPayload {
  tranId: string;
  valId?: string;
  status?: string;
  error?: string;
}

export interface ListPaymentsQuery {
  page: number;
  limit: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validatePaymentIdParam(rawId: unknown, field = "id"): ObjectId {
  if (typeof rawId !== "string" || !OBJECT_ID_HEX_PATTERN.test(rawId)) {
    throw ApiError.badRequest(`Invalid ${field} format`, [
      {
        field,
        code: "INVALID_OBJECT_ID",
        message: `${field} must be a valid 24-character hex ObjectId`,
      },
    ]);
  }
  return new ObjectId(rawId);
}

export function validateInitiatePaymentInput(body: unknown): InitiatePaymentInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!INITIATE_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' cannot be supplied when initiating payment`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Payment initiation contains disallowed fields", errors);
  }

  if (typeof body.appointmentId !== "string" || !OBJECT_ID_HEX_PATTERN.test(body.appointmentId)) {
    throw ApiError.badRequest("Invalid appointmentId", [
      {
        field: "appointmentId",
        code: "INVALID_APPOINTMENT_ID",
        message: "appointmentId must be a valid 24-character hex ObjectId",
      },
    ]);
  }

  return { appointmentId: new ObjectId(body.appointmentId) };
}

function readCallbackString(
  source: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | undefined {
  const value = source[key];
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    return undefined;
  }
  return trimmed;
}

export function validateSslCommerzCallbackPayload(
  body: unknown,
  requireValId: boolean,
): SslCommerzCallbackPayload {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid gateway callback payload");
  }

  const tranId = readCallbackString(body, "tran_id", TRANSACTION_ID_MAX_LENGTH);
  if (!tranId) {
    throw ApiError.badRequest("Missing or invalid tran_id", [
      {
        field: "tran_id",
        code: "INVALID_TRANSACTION_ID",
        message: "tran_id is required",
      },
    ]);
  }

  const valId = readCallbackString(body, "val_id", VAL_ID_MAX_LENGTH);
  if (requireValId && !valId) {
    throw ApiError.badRequest("Missing or invalid val_id", [
      {
        field: "val_id",
        code: "INVALID_GATEWAY_TRANSACTION_ID",
        message: "val_id is required for payment validation",
      },
    ]);
  }

  return {
    tranId,
    valId,
    status: readCallbackString(body, "status", 50),
    error: readCallbackString(body, "error", 500),
  };
}

export function validateListPaymentsQuery(
  query: Record<string, unknown>,
): ListPaymentsQuery {
  const parseIntParam = (raw: unknown, field: "page" | "limit", fallback: number, max?: number) => {
    if (raw === undefined || raw === "") {
      return fallback;
    }
    if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
      throw ApiError.badRequest(`Invalid ${field} query parameter`, [
        { field, code: "INVALID_QUERY_PARAM", message: `${field} must be a positive integer` },
      ]);
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || (max !== undefined && value > max)) {
      throw ApiError.badRequest(`Invalid ${field} query parameter`, [
        {
          field,
          code: "INVALID_QUERY_PARAM",
          message:
            max !== undefined
              ? `${field} must be between 1 and ${max}`
              : `${field} must be >= 1`,
        },
      ]);
    }
    return value;
  };

  return {
    page: parseIntParam(query.page, "page", DEFAULT_PAGE),
    limit: parseIntParam(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT),
  };
}
