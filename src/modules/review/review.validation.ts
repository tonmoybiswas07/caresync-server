import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";
import {
  REVIEW_COMMENT_MAX_LENGTH,
  REVIEW_MAX_RATING,
  REVIEW_MIN_RATING,
} from "./review.schema.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const CREATE_REVIEW_ALLOWED_KEYS = new Set(["appointmentId", "rating", "comment"]);
const UPDATE_REVIEW_ALLOWED_KEYS = new Set(["rating", "comment"]);

export interface CreateReviewPayload {
  appointmentId: ObjectId;
  rating: number;
  comment: string | null;
}

export interface UpdateReviewPayload {
  rating?: number;
  comment?: string | null;
}

export interface ListReviewsQuery {
  page: number;
  limit: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateReviewIdParam(rawId: unknown, field = "id"): ObjectId {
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

function validateRating(value: unknown, errors: ApiErrorDetail[]): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < REVIEW_MIN_RATING ||
    value > REVIEW_MAX_RATING
  ) {
    errors.push({
      field: "rating",
      code: "INVALID_RATING",
      message: `rating must be an integer between ${REVIEW_MIN_RATING} and ${REVIEW_MAX_RATING}`,
    });
    return undefined;
  }
  return value;
}

function validateComment(
  value: unknown,
  errors: ApiErrorDetail[],
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    errors.push({
      field: "comment",
      code: "INVALID_COMMENT",
      message: `comment must be a string or null (max ${REVIEW_COMMENT_MAX_LENGTH} characters)`,
    });
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > REVIEW_COMMENT_MAX_LENGTH) {
    errors.push({
      field: "comment",
      code: "INVALID_COMMENT",
      message: `comment must not exceed ${REVIEW_COMMENT_MAX_LENGTH} characters`,
    });
    return undefined;
  }
  return trimmed;
}

export function validateCreateReviewInput(body: unknown): CreateReviewPayload {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!CREATE_REVIEW_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' is not allowed when submitting a review`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Review payload contains disallowed fields", errors);
  }

  let appointmentId: ObjectId | undefined;
  if (
    typeof body.appointmentId !== "string" ||
    !OBJECT_ID_HEX_PATTERN.test(body.appointmentId)
  ) {
    errors.push({
      field: "appointmentId",
      code: "INVALID_APPOINTMENT_ID",
      message: "appointmentId must be a valid 24-character hex ObjectId",
    });
  } else {
    appointmentId = new ObjectId(body.appointmentId);
  }

  const rating = validateRating(body.rating, errors);
  const comment = validateComment(body.comment, errors);

  if (errors.length > 0) {
    throw ApiError.badRequest("Review validation failed", errors);
  }

  return {
    appointmentId: appointmentId!,
    rating: rating!,
    comment: comment ?? null,
  };
}

export function validateUpdateReviewInput(body: unknown): UpdateReviewPayload {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!UPDATE_REVIEW_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' cannot be modified`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Review update contains disallowed fields", errors);
  }

  const update: UpdateReviewPayload = {};
  if (body.rating !== undefined) {
    update.rating = validateRating(body.rating, errors);
  }
  const comment = validateComment(body.comment, errors);
  if (comment !== undefined) {
    update.comment = comment;
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Review validation failed", errors);
  }

  if (Object.keys(update).length === 0) {
    throw ApiError.badRequest("At least one editable field must be provided", [
      { code: "EMPTY_UPDATE", message: "Provide rating and/or comment to update" },
    ]);
  }

  return update;
}

export function validateListReviewsQuery(
  query: Record<string, unknown>,
): ListReviewsQuery {
  const parseIntParam = (raw: unknown, field: "page" | "limit", fallback: number, max?: number) => {
    if (raw === undefined || raw === "") return fallback;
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
