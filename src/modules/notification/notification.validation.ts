import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";
import {
  NOTIFICATION_ACTION_URL_MAX_LENGTH,
  NOTIFICATION_ACTION_URL_PATTERN,
  NOTIFICATION_MESSAGE_MAX_LENGTH,
  NOTIFICATION_TITLE_MAX_LENGTH,
} from "./notification.schema.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const NOTIFICATION_ACTION_URL_REGEX = new RegExp(NOTIFICATION_ACTION_URL_PATTERN);
const HTML_TAG_PATTERN = /<[^>]*>/;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const SYSTEM_NOTIFICATION_ALLOWED_KEYS = new Set([
  "recipientId",
  "title",
  "message",
  "actionUrl",
]);

export interface ListNotificationsQuery {
  page: number;
  limit: number;
  isRead?: boolean;
}

export interface CreateSystemNotificationInput {
  recipientId: ObjectId;
  title: string;
  message: string;
  actionUrl: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateNotificationIdParam(rawId: unknown, field = "id"): ObjectId {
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

export function validateListNotificationsQuery(
  query: Record<string, unknown>,
): ListNotificationsQuery {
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

  const page = parseIntParam(query.page, "page", DEFAULT_PAGE);
  const limit = parseIntParam(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  let isRead: boolean | undefined;
  if (query.isRead !== undefined && query.isRead !== "") {
    if (query.isRead === "true") {
      isRead = true;
    } else if (query.isRead === "false") {
      isRead = false;
    } else {
      throw ApiError.badRequest("Invalid isRead query parameter", [
        { field: "isRead", code: "INVALID_QUERY_PARAM", message: "isRead must be 'true' or 'false'" },
      ]);
    }
  }

  return { page, limit, isRead };
}

export function validateCreateSystemNotificationInput(
  body: unknown,
): CreateSystemNotificationInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!SYSTEM_NOTIFICATION_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' is not allowed`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("System notification payload contains disallowed fields", errors);
  }

  let recipientId: ObjectId | undefined;
  if (typeof body.recipientId !== "string" || !OBJECT_ID_HEX_PATTERN.test(body.recipientId)) {
    errors.push({
      field: "recipientId",
      code: "INVALID_RECIPIENT_ID",
      message: "recipientId must be a valid 24-character hex ObjectId",
    });
  } else {
    recipientId = new ObjectId(body.recipientId);
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (
    title.length === 0 ||
    title.length > NOTIFICATION_TITLE_MAX_LENGTH ||
    HTML_TAG_PATTERN.test(title)
  ) {
    errors.push({
      field: "title",
      code: "INVALID_TITLE",
      message: `title must be plain text between 1 and ${NOTIFICATION_TITLE_MAX_LENGTH} characters`,
    });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (
    message.length === 0 ||
    message.length > NOTIFICATION_MESSAGE_MAX_LENGTH ||
    HTML_TAG_PATTERN.test(message)
  ) {
    errors.push({
      field: "message",
      code: "INVALID_MESSAGE",
      message: `message must be plain text between 1 and ${NOTIFICATION_MESSAGE_MAX_LENGTH} characters`,
    });
  }

  let actionUrl: string | null = null;
  if (body.actionUrl !== undefined && body.actionUrl !== null) {
    if (typeof body.actionUrl !== "string") {
      errors.push({
        field: "actionUrl",
        code: "INVALID_ACTION_URL",
        message: "actionUrl must be a safe internal path or null",
      });
    } else {
      const trimmed = body.actionUrl.trim();
      if (trimmed.length > 0) {
        if (
          trimmed.length > NOTIFICATION_ACTION_URL_MAX_LENGTH ||
          !NOTIFICATION_ACTION_URL_REGEX.test(trimmed)
        ) {
          errors.push({
            field: "actionUrl",
            code: "INVALID_ACTION_URL",
            message: "actionUrl must be a safe internal path beginning with a single '/'",
          });
        } else {
          actionUrl = trimmed;
        }
      }
    }
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Notification validation failed", errors);
  }

  return {
    recipientId: recipientId!,
    title,
    message,
    actionUrl,
  };
}
