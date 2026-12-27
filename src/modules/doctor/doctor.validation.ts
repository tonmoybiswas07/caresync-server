import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const SEARCH_MAX_LENGTH = 100;
const SPECIALIZATION_MAX_LENGTH = 120;
const MAX_EXPERIENCE_YEARS = 80;
const MAX_RATING = 5;

export const DOCTOR_SORT_FIELDS = ["rating", "experience", "fee", "name"] as const;
export type DoctorSortField = (typeof DOCTOR_SORT_FIELDS)[number];

export const SORT_ORDERS = ["asc", "desc"] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

export interface ListPublicDoctorsQuery {
  page: number;
  limit: number;
  search?: string;
  specialization?: string;
  clinicId?: ObjectId;
  minFee?: number;
  maxFee?: number;
  minExperience?: number;
  maxExperience?: number;
  minRating?: number;
  available?: boolean;
  sortBy: DoctorSortField;
  order: SortOrder;
}

function parsePositiveInt(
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

function parseNonNegativeNumber(
  raw: unknown,
  field: string,
  max: number | undefined,
  errors: ApiErrorDetail[],
): number | undefined {
  if (raw === undefined || raw === "") {
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push({
      field,
      code: "INVALID_QUERY_PARAM",
      message: `${field} must be a number`,
    });
    return undefined;
  }
  const trimmed = raw.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    errors.push({
      field,
      code: "INVALID_QUERY_PARAM",
      message: `${field} must be a valid non-negative number`,
    });
    return undefined;
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || (max !== undefined && value > max)) {
    errors.push({
      field,
      code: "INVALID_QUERY_PARAM",
      message:
        max !== undefined
          ? `${field} must be between 0 and ${max}`
          : `${field} must be >= 0`,
    });
    return undefined;
  }
  return value;
}

function parseOptionalString(
  raw: unknown,
  field: string,
  maxLength: number,
  errors: ApiErrorDetail[],
): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push({
      field,
      code: "INVALID_QUERY_PARAM",
      message: `${field} must be a string`,
    });
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    errors.push({
      field,
      code: "INVALID_QUERY_PARAM",
      message: `${field} must not exceed ${maxLength} characters`,
    });
    return undefined;
  }
  return trimmed.length > 0 ? trimmed : undefined;
}

export function validateDoctorIdParam(rawId: unknown): ObjectId {
  if (typeof rawId !== "string" || !OBJECT_ID_HEX_PATTERN.test(rawId)) {
    throw ApiError.badRequest("Invalid doctor ID format", [
      {
        field: "id",
        code: "INVALID_OBJECT_ID",
        message: "id must be a valid 24-character hex ObjectId",
      },
    ]);
  }
  return new ObjectId(rawId);
}

export function validateListPublicDoctorsQuery(
  query: Record<string, unknown>,
): ListPublicDoctorsQuery {
  const page = parsePositiveInt(query.page, "page", DEFAULT_PAGE);
  const limit = parsePositiveInt(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  const errors: ApiErrorDetail[] = [];
  const search = parseOptionalString(query.search, "search", SEARCH_MAX_LENGTH, errors);
  const specialization = parseOptionalString(
    query.specialization,
    "specialization",
    SPECIALIZATION_MAX_LENGTH,
    errors,
  );

  let clinicId: ObjectId | undefined;
  if (query.clinicId !== undefined && query.clinicId !== "") {
    if (typeof query.clinicId !== "string" || !OBJECT_ID_HEX_PATTERN.test(query.clinicId)) {
      errors.push({
        field: "clinicId",
        code: "INVALID_OBJECT_ID",
        message: "clinicId must be a valid 24-character hex ObjectId",
      });
    } else {
      clinicId = new ObjectId(query.clinicId);
    }
  }

  const minFee = parseNonNegativeNumber(query.minFee, "minFee", undefined, errors);
  const maxFee = parseNonNegativeNumber(query.maxFee, "maxFee", undefined, errors);
  if (minFee !== undefined && maxFee !== undefined && minFee > maxFee) {
    errors.push({
      field: "minFee",
      code: "INVALID_FEE_RANGE",
      message: "minFee must not be greater than maxFee",
    });
  }

  const minExperience = parseNonNegativeNumber(
    query.minExperience,
    "minExperience",
    MAX_EXPERIENCE_YEARS,
    errors,
  );
  const maxExperience = parseNonNegativeNumber(
    query.maxExperience,
    "maxExperience",
    MAX_EXPERIENCE_YEARS,
    errors,
  );
  if (
    minExperience !== undefined &&
    maxExperience !== undefined &&
    minExperience > maxExperience
  ) {
    errors.push({
      field: "minExperience",
      code: "INVALID_EXPERIENCE_RANGE",
      message: "minExperience must not be greater than maxExperience",
    });
  }

  const minRating = parseNonNegativeNumber(query.minRating, "minRating", MAX_RATING, errors);

  let available: boolean | undefined;
  if (query.available !== undefined && query.available !== "") {
    if (query.available === "true") {
      available = true;
    } else if (query.available === "false") {
      available = false;
    } else {
      errors.push({
        field: "available",
        code: "INVALID_QUERY_PARAM",
        message: "available must be 'true' or 'false'",
      });
    }
  }

  let sortBy: DoctorSortField = "rating";
  if (query.sortBy !== undefined && query.sortBy !== "") {
    if (
      typeof query.sortBy !== "string" ||
      !(DOCTOR_SORT_FIELDS as readonly string[]).includes(query.sortBy)
    ) {
      errors.push({
        field: "sortBy",
        code: "INVALID_SORT_FIELD",
        message: `sortBy must be one of: ${DOCTOR_SORT_FIELDS.join(", ")}`,
      });
    } else {
      sortBy = query.sortBy as DoctorSortField;
    }
  }

  let order: SortOrder = sortBy === "fee" || sortBy === "name" ? "asc" : "desc";
  if (query.order !== undefined && query.order !== "") {
    if (
      typeof query.order !== "string" ||
      !(SORT_ORDERS as readonly string[]).includes(query.order)
    ) {
      errors.push({
        field: "order",
        code: "INVALID_SORT_ORDER",
        message: `order must be one of: ${SORT_ORDERS.join(", ")}`,
      });
    } else {
      order = query.order as SortOrder;
    }
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Invalid doctor search parameters", errors);
  }

  return {
    page,
    limit,
    search,
    specialization,
    clinicId,
    minFee,
    maxFee,
    minExperience,
    maxExperience,
    minRating,
    available,
    sortBy,
    order,
  };
}
