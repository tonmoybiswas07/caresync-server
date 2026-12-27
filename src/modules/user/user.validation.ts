import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";
import {
  PASSWORD_MAX_LENGTH,
  validatePasswordComplexity,
} from "../auth/auth.validation.js";
import { USER_ROLES, USER_STATUSES, type UserRole, type UserStatus } from "./user.schema.js";

const NAME_MAX_LENGTH = 100;
const PROFILE_IMAGE_MAX_LENGTH = 2048;
const SEARCH_MAX_LENGTH = 100;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const ALLOWED_PROFILE_UPDATE_KEYS = new Set(["name", "profileImage"]);
const ALLOWED_STATUS_UPDATE_KEYS = new Set(["status"]);
const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;

export interface UpdateMyProfileInput {
  name?: string;
  profileImage?: string | null;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

export interface UpdateAvatarInput {
  profileImage: string | null;
}

export interface ListUsersQuery {
  page: number;
  limit: number;
  search?: string;
  role?: UserRole;
  status?: UserStatus;
}

export interface UpdateUserStatusInput {
  status: UserStatus;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function validateProfileImageValue(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw ApiError.badRequest("Invalid profileImage", [
      {
        field: "profileImage",
        code: "INVALID_PROFILE_IMAGE",
        message: "profileImage must be a safe http(s) URL, internal path, or null",
      },
    ]);
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (
    trimmed.length > PROFILE_IMAGE_MAX_LENGTH ||
    hasControlCharacter(trimmed) ||
    /\s/.test(trimmed)
  ) {
    throw ApiError.badRequest("Invalid profileImage", [
      {
        field: "profileImage",
        code: "INVALID_PROFILE_IMAGE",
        message: `profileImage must be a valid URL or path (max ${PROFILE_IMAGE_MAX_LENGTH} characters)`,
      },
    ]);
  }

  // Allow safe internal relative paths starting with a single '/'.
  if (trimmed.startsWith("/")) {
    if (
      trimmed.startsWith("//") ||
      trimmed.includes("\\") ||
      trimmed.split(/[?#]/, 1)[0]?.split("/").some((segment) => segment === "." || segment === "..")
    ) {
      throw ApiError.badRequest("Invalid profileImage", [
        {
          field: "profileImage",
          code: "INVALID_PROFILE_IMAGE",
          message: "profileImage path must not be protocol-relative or contain dot segments",
        },
      ]);
    }
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw ApiError.badRequest("Invalid profileImage", [
      {
        field: "profileImage",
        code: "INVALID_PROFILE_IMAGE",
        message: "profileImage must be a safe http(s) URL, internal path, or null",
      },
    ]);
  }

  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    throw ApiError.badRequest("Invalid profileImage", [
      {
        field: "profileImage",
        code: "INVALID_PROFILE_IMAGE",
        message: "profileImage must use http:// or https:// without embedded credentials",
      },
    ]);
  }

  return trimmed;
}

export function validateUserIdParam(rawId: unknown): ObjectId {
  if (typeof rawId !== "string" || !OBJECT_ID_HEX_PATTERN.test(rawId)) {
    throw ApiError.badRequest("Invalid user ID format", [
      { field: "id", code: "INVALID_OBJECT_ID", message: "id must be a valid 24-character hex ObjectId" },
    ]);
  }
  return new ObjectId(rawId);
}

/**
 * Validates self-service profile updates. Only `name` and `profileImage` are
 * supported by the current User schema; any unexpected or protected fields
 * (such as `role`, `status`, `passwordHash`, `email`) are explicitly rejected.
 */
export function validateUpdateMyProfileInput(body: unknown): UpdateMyProfileInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!ALLOWED_PROFILE_UPDATE_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' cannot be updated through profile settings`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Profile update contains disallowed fields", errors);
  }

  const update: UpdateMyProfileInput = {};

  if (body.name !== undefined) {
    const trimmed = typeof body.name === "string" ? body.name.trim() : "";
    if (trimmed.length === 0 || trimmed.length > NAME_MAX_LENGTH) {
      errors.push({
        field: "name",
        code: "INVALID_NAME",
        message: `Name must be a non-empty string (max ${NAME_MAX_LENGTH} characters)`,
      });
    } else {
      update.name = trimmed;
    }
  }

  if (body.profileImage !== undefined) {
    update.profileImage = validateProfileImageValue(body.profileImage);
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Profile validation failed", errors);
  }

  if (Object.keys(update).length === 0) {
    throw ApiError.badRequest("At least one editable field must be provided", [
      { code: "EMPTY_UPDATE", message: "Provide name and/or profileImage to update" },
    ]);
  }

  return update;
}

export function validateChangePasswordInput(body: unknown): ChangePasswordInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];

  const currentPassword =
    typeof body.currentPassword === "string" ? body.currentPassword : "";
  if (currentPassword.length === 0 || currentPassword.length > PASSWORD_MAX_LENGTH) {
    errors.push({
      field: "currentPassword",
      code: "INVALID_CURRENT_PASSWORD",
      message: "currentPassword is required",
    });
  }

  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  if (newPassword.length === 0) {
    errors.push({
      field: "newPassword",
      code: "INVALID_NEW_PASSWORD",
      message: "newPassword is required",
    });
  } else {
    const complexityIssue = validatePasswordComplexity(newPassword);
    if (complexityIssue) {
      errors.push({
        field: "newPassword",
        code: "WEAK_PASSWORD",
        message: complexityIssue,
      });
    } else if (newPassword === currentPassword) {
      errors.push({
        field: "newPassword",
        code: "SAME_PASSWORD",
        message: "newPassword must be different from currentPassword",
      });
    }
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Password change validation failed", errors);
  }

  return { currentPassword, newPassword };
}

export function validateUpdateAvatarInput(body: unknown): UpdateAvatarInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }
  if (!("profileImage" in body)) {
    throw ApiError.badRequest("profileImage is required", [
      { field: "profileImage", code: "INVALID_PROFILE_IMAGE", message: "Provide profileImage URL, path, or null" },
    ]);
  }
  return { profileImage: validateProfileImageValue(body.profileImage) };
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
        message: max !== undefined ? `${field} must be between 1 and ${max}` : `${field} must be >= 1`,
      },
    ]);
  }
  return value;
}

export function validateListUsersQuery(query: Record<string, unknown>): ListUsersQuery {
  const page = parsePositiveInt(query.page, "page", DEFAULT_PAGE);
  const limit = parsePositiveInt(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  let search: string | undefined;
  if (query.search !== undefined) {
    if (typeof query.search !== "string") {
      throw ApiError.badRequest("Invalid search query parameter", [
        { field: "search", code: "INVALID_QUERY_PARAM", message: "search must be a string" },
      ]);
    }
    const trimmed = query.search.trim();
    if (trimmed.length > SEARCH_MAX_LENGTH) {
      throw ApiError.badRequest("Invalid search query parameter", [
        {
          field: "search",
          code: "INVALID_QUERY_PARAM",
          message: `search must not exceed ${SEARCH_MAX_LENGTH} characters`,
        },
      ]);
    }
    if (trimmed.length > 0) {
      search = trimmed;
    }
  }

  let role: UserRole | undefined;
  if (query.role !== undefined && query.role !== "") {
    if (typeof query.role !== "string" || !(USER_ROLES as readonly string[]).includes(query.role)) {
      throw ApiError.badRequest("Invalid role query parameter", [
        {
          field: "role",
          code: "INVALID_QUERY_PARAM",
          message: `role must be one of: ${USER_ROLES.join(", ")}`,
        },
      ]);
    }
    role = query.role as UserRole;
  }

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

  return { page, limit, search, role, status };
}

export function validateUpdateUserStatusInput(body: unknown): UpdateUserStatusInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!ALLOWED_STATUS_UPDATE_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' cannot be modified through the status endpoint`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Status update contains disallowed fields", errors);
  }

  if (
    typeof body.status !== "string" ||
    !(USER_STATUSES as readonly string[]).includes(body.status)
  ) {
    throw ApiError.badRequest("Invalid status", [
      {
        field: "status",
        code: "INVALID_STATUS",
        message: `status must be one of: ${USER_STATUSES.join(", ")}`,
      },
    ]);
  }

  return { status: body.status as UserStatus };
}
