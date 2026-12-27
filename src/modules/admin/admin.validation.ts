import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import { USER_STATUSES, type UserStatus } from "../user/user.schema.js";
import {
  DOCTOR_VERIFICATION_STATUSES,
  type DoctorVerificationStatus,
} from "../doctor-profile/doctor-profile.schema.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

export interface ListOperatorsQuery {
  page: number;
  limit: number;
  status?: UserStatus;
  search?: string;
}

export interface ListPendingVerificationsQuery {
  page: number;
  limit: number;
  verificationStatus: DoctorVerificationStatus;
  specialization?: string;
}

export interface UpdateOperatorStatusInput {
  status: UserStatus;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseIntParam(
  raw: unknown,
  field: "page" | "limit",
  fallback: number,
  max?: number,
): number {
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
}

export function validateAdminObjectIdParam(rawId: unknown, field = "id"): ObjectId {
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

export function validateListOperatorsQuery(
  query: Record<string, unknown>,
): ListOperatorsQuery {
  const page = parseIntParam(query.page, "page", DEFAULT_PAGE);
  const limit = parseIntParam(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  let status: UserStatus | undefined;
  if (query.status !== undefined && query.status !== "") {
    if (
      typeof query.status !== "string" ||
      !(USER_STATUSES as readonly string[]).includes(query.status)
    ) {
      throw ApiError.badRequest("Invalid status query parameter", [
        {
          field: "status",
          code: "INVALID_QUERY_PARAM",
          message: `status must be one of: ${USER_STATUSES.join(", ")}`,
        },
      ]);
    }
    status = query.status as UserStatus;
  }

  let search: string | undefined;
  if (query.search !== undefined && query.search !== "") {
    if (typeof query.search !== "string") {
      throw ApiError.badRequest("Invalid search query parameter", [
        { field: "search", code: "INVALID_QUERY_PARAM", message: "search must be a string" },
      ]);
    }
    const trimmed = query.search.trim();
    if (trimmed.length > 100) {
      throw ApiError.badRequest("Invalid search query parameter", [
        {
          field: "search",
          code: "INVALID_QUERY_PARAM",
          message: "search must be at most 100 characters",
        },
      ]);
    }
    if (trimmed.length > 0) {
      search = trimmed;
    }
  }

  return { page, limit, status, search };
}

export function validateListVerificationsQuery(
  query: Record<string, unknown>,
): ListPendingVerificationsQuery {
  const page = parseIntParam(query.page, "page", DEFAULT_PAGE);
  const limit = parseIntParam(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  let verificationStatus: DoctorVerificationStatus = "pending";
  if (query.verificationStatus !== undefined && query.verificationStatus !== "") {
    if (
      typeof query.verificationStatus !== "string" ||
      !(DOCTOR_VERIFICATION_STATUSES as readonly string[]).includes(query.verificationStatus)
    ) {
      throw ApiError.badRequest("Invalid verificationStatus query parameter", [
        {
          field: "verificationStatus",
          code: "INVALID_QUERY_PARAM",
          message: `verificationStatus must be one of: ${DOCTOR_VERIFICATION_STATUSES.join(", ")}`,
        },
      ]);
    }
    verificationStatus = query.verificationStatus as DoctorVerificationStatus;
  }

  let specialization: string | undefined;
  if (query.specialization !== undefined && query.specialization !== "") {
    if (typeof query.specialization !== "string") {
      throw ApiError.badRequest("Invalid specialization query parameter", [
        {
          field: "specialization",
          code: "INVALID_QUERY_PARAM",
          message: "specialization must be a string",
        },
      ]);
    }
    const trimmed = query.specialization.trim();
    if (trimmed.length > 0) {
      specialization = trimmed;
    }
  }

  return { page, limit, verificationStatus, specialization };
}

export function validateUpdateOperatorStatusInput(
  body: unknown,
): UpdateOperatorStatusInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }
  const keys = Object.keys(body);
  const disallowed = keys.filter((k) => k !== "status");
  if (disallowed.length > 0) {
    throw ApiError.badRequest(
      "Operator status update contains disallowed fields",
      disallowed.map((field) => ({
        field,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${field}' is not allowed`,
      })),
    );
  }
  if (
    typeof body.status !== "string" ||
    !(USER_STATUSES as readonly string[]).includes(body.status)
  ) {
    throw ApiError.badRequest("Invalid status value", [
      {
        field: "status",
        code: "INVALID_STATUS",
        message: `status must be one of: ${USER_STATUSES.join(", ")}`,
      },
    ]);
  }
  return { status: body.status as UserStatus };
}
