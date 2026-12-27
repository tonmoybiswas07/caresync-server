import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX_LENGTH = 120;
const SLUG_MAX_LENGTH = 100;
const DESCRIPTION_MAX_LENGTH = 2000;
const ICON_MAX_LENGTH = 100;
const IMAGE_MAX_LENGTH = 2048;
const SEARCH_MAX_LENGTH = 100;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const EDITABLE_DEPARTMENT_KEYS = new Set([
  "name",
  "slug",
  "description",
  "icon",
  "image",
  "isActive",
  "displayOrder",
]);

export interface CreateDepartmentPayload {
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  image: string | null;
  isActive: boolean;
  displayOrder: number;
}

export interface UpdateDepartmentPayload {
  name?: string;
  slug?: string;
  description?: string | null;
  icon?: string | null;
  image?: string | null;
  isActive?: boolean;
  displayOrder?: number;
}

export interface ListDepartmentsQuery {
  page: number;
  limit: number;
  search?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function validateOptionalNullableString(
  value: unknown,
  field: string,
  maxLength: number,
  errors: ApiErrorDetail[],
): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    errors.push({
      field,
      code: "INVALID_STRING",
      message: `${field} must be a string or null`,
    });
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > maxLength) {
    errors.push({
      field,
      code: "INVALID_STRING",
      message: `${field} must not exceed ${maxLength} characters`,
    });
    return undefined;
  }
  return trimmed;
}

export function validateDepartmentIdParam(rawId: unknown): ObjectId {
  if (typeof rawId !== "string" || !OBJECT_ID_HEX_PATTERN.test(rawId)) {
    throw ApiError.badRequest("Invalid department ID format", [
      {
        field: "id",
        code: "INVALID_OBJECT_ID",
        message: "id must be a valid 24-character hex ObjectId",
      },
    ]);
  }
  return new ObjectId(rawId);
}

export function validateCreateDepartmentInput(body: unknown): CreateDepartmentPayload {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!EDITABLE_DEPARTMENT_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' is not allowed`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Department payload contains disallowed fields", errors);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length === 0 || name.length > NAME_MAX_LENGTH) {
    errors.push({
      field: "name",
      code: "INVALID_NAME",
      message: `name is required and must be between 1 and ${NAME_MAX_LENGTH} characters`,
    });
  }

  const rawSlug = body.slug === undefined ? toSlug(name) : body.slug;
  const slug = typeof rawSlug === "string" ? rawSlug.trim().toLowerCase() : "";
  if (slug.length === 0 || slug.length > SLUG_MAX_LENGTH || !SLUG_REGEX.test(slug)) {
    errors.push({
      field: "slug",
      code: "INVALID_SLUG",
      message: "slug must contain lowercase letters, digits, and single hyphens only",
    });
  }

  const description = validateOptionalNullableString(
    body.description,
    "description",
    DESCRIPTION_MAX_LENGTH,
    errors,
  );
  const icon = validateOptionalNullableString(body.icon, "icon", ICON_MAX_LENGTH, errors);
  const image = validateOptionalNullableString(body.image, "image", IMAGE_MAX_LENGTH, errors);

  let isActive = true;
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") {
      errors.push({
        field: "isActive",
        code: "INVALID_BOOLEAN",
        message: "isActive must be a boolean",
      });
    } else {
      isActive = body.isActive;
    }
  }

  let displayOrder = 0;
  if (body.displayOrder !== undefined) {
    if (
      typeof body.displayOrder !== "number" ||
      !Number.isFinite(body.displayOrder) ||
      body.displayOrder < 0
    ) {
      errors.push({
        field: "displayOrder",
        code: "INVALID_DISPLAY_ORDER",
        message: "displayOrder must be a non-negative number",
      });
    } else {
      displayOrder = body.displayOrder;
    }
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Department validation failed", errors);
  }

  return {
    name,
    slug,
    description: description ?? null,
    icon: icon ?? null,
    image: image ?? null,
    isActive,
    displayOrder,
  };
}

export function validateUpdateDepartmentInput(body: unknown): UpdateDepartmentPayload {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!EDITABLE_DEPARTMENT_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' cannot be modified`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Department update contains disallowed fields", errors);
  }

  const update: UpdateDepartmentPayload = {};

  if (body.name !== undefined) {
    const trimmed = typeof body.name === "string" ? body.name.trim() : "";
    if (trimmed.length === 0 || trimmed.length > NAME_MAX_LENGTH) {
      errors.push({
        field: "name",
        code: "INVALID_NAME",
        message: `name must be between 1 and ${NAME_MAX_LENGTH} characters`,
      });
    } else {
      update.name = trimmed;
    }
  }

  if (body.slug !== undefined) {
    const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
    if (slug.length === 0 || slug.length > SLUG_MAX_LENGTH || !SLUG_REGEX.test(slug)) {
      errors.push({
        field: "slug",
        code: "INVALID_SLUG",
        message: "slug must contain lowercase letters, digits, and single hyphens only",
      });
    } else {
      update.slug = slug;
    }
  }

  const description = validateOptionalNullableString(
    body.description,
    "description",
    DESCRIPTION_MAX_LENGTH,
    errors,
  );
  if (description !== undefined) {
    update.description = description;
  }

  const icon = validateOptionalNullableString(body.icon, "icon", ICON_MAX_LENGTH, errors);
  if (icon !== undefined) {
    update.icon = icon;
  }

  const image = validateOptionalNullableString(body.image, "image", IMAGE_MAX_LENGTH, errors);
  if (image !== undefined) {
    update.image = image;
  }

  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") {
      errors.push({
        field: "isActive",
        code: "INVALID_BOOLEAN",
        message: "isActive must be a boolean",
      });
    } else {
      update.isActive = body.isActive;
    }
  }

  if (body.displayOrder !== undefined) {
    if (
      typeof body.displayOrder !== "number" ||
      !Number.isFinite(body.displayOrder) ||
      body.displayOrder < 0
    ) {
      errors.push({
        field: "displayOrder",
        code: "INVALID_DISPLAY_ORDER",
        message: "displayOrder must be a non-negative number",
      });
    } else {
      update.displayOrder = body.displayOrder;
    }
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Department validation failed", errors);
  }

  if (Object.keys(update).length === 0) {
    throw ApiError.badRequest("At least one editable field must be provided", [
      { code: "EMPTY_UPDATE", message: "Provide at least one department field to update" },
    ]);
  }

  return update;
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

export function validateListDepartmentsQuery(
  query: Record<string, unknown>,
): ListDepartmentsQuery {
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

  return { page, limit, search };
}
