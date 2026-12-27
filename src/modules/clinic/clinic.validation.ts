import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";
import {
  WEEKDAYS,
  type GeoPoint,
  type OpeningHours,
  type Weekday,
} from "./clinic.schema.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_REGEX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PHONE_REGEX = /^\+?[0-9(][0-9()\-\s]{5,16}[0-9]$/;
const TIME_REGEX = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const WEEKDAY_SET = new Set<string>(WEEKDAYS);

const NAME_MAX_LENGTH = 150;
const SLUG_MAX_LENGTH = 120;
const DESCRIPTION_MAX_LENGTH = 2000;
const URL_MAX_LENGTH = 2048;
const MAX_IMAGES = 20;
const EMAIL_MAX_LENGTH = 254;
const PHONE_MAX_LENGTH = 20;
const ADDRESS_MAX_LENGTH = 300;
const LOCALITY_MAX_LENGTH = 100;
const POSTAL_CODE_MAX_LENGTH = 30;
const MAX_FACILITIES = 50;
const FACILITY_MAX_LENGTH = 120;
const SEARCH_MAX_LENGTH = 100;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const EDITABLE_CLINIC_KEYS = new Set([
  "name",
  "slug",
  "description",
  "logo",
  "images",
  "email",
  "phone",
  "address",
  "city",
  "state",
  "country",
  "postalCode",
  "location",
  "facilities",
  "openingHours",
  "isActive",
]);

export interface CreateClinicPayload {
  name: string;
  slug: string;
  description: string | null;
  logo: string | null;
  images: string[];
  email: string | null;
  phone: string | null;
  address: string;
  city: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
  location: GeoPoint | null;
  facilities: string[];
  openingHours: OpeningHours;
  isActive: boolean;
}

export interface UpdateClinicPayload {
  name?: string;
  slug?: string;
  description?: string | null;
  logo?: string | null;
  images?: string[];
  email?: string | null;
  phone?: string | null;
  address?: string;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postalCode?: string | null;
  location?: GeoPoint | null;
  facilities?: string[];
  openingHours?: OpeningHours;
  isActive?: boolean;
}

export interface ListClinicsQuery {
  page: number;
  limit: number;
  search?: string;
  city?: string;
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

function validateStringArray(
  value: unknown,
  field: string,
  maxItems: number,
  maxItemLength: number,
  errors: ApiErrorDetail[],
): string[] | undefined {
  if (!Array.isArray(value) || value.length > maxItems) {
    errors.push({
      field,
      code: "INVALID_ARRAY",
      message: `${field} must be an array with at most ${maxItems} entries`,
    });
    return undefined;
  }
  const normalized: string[] = [];
  for (const [index, item] of value.entries()) {
    if (typeof item !== "string") {
      errors.push({
        field: `${field}[${index}]`,
        code: "INVALID_ARRAY_ITEM",
        message: `${field}[${index}] must be a non-empty string`,
      });
      return undefined;
    }
    const trimmed = item.trim();
    if (trimmed.length === 0 || trimmed.length > maxItemLength) {
      errors.push({
        field: `${field}[${index}]`,
        code: "INVALID_ARRAY_ITEM",
        message: `${field}[${index}] must be between 1 and ${maxItemLength} characters`,
      });
      return undefined;
    }
    normalized.push(trimmed);
  }
  return normalized;
}

function validateLocation(
  value: unknown,
  errors: ApiErrorDetail[],
): GeoPoint | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (!isPlainObject(value) || value.type !== "Point" || !Array.isArray(value.coordinates)) {
    errors.push({
      field: "location",
      code: "INVALID_LOCATION",
      message: "location must be a GeoJSON Point { type: 'Point', coordinates: [lng, lat] } or null",
    });
    return undefined;
  }

  for (const key of Object.keys(value)) {
    if (key !== "type" && key !== "coordinates") {
      errors.push({
        field: "location",
        code: "INVALID_LOCATION",
        message: `Unexpected property '${key}' in location`,
      });
      return undefined;
    }
  }

  if (value.coordinates.length !== 2) {
    errors.push({
      field: "location.coordinates",
      code: "INVALID_LOCATION",
      message: "location.coordinates must be [longitude, latitude]",
    });
    return undefined;
  }

  const [lng, lat] = value.coordinates;
  if (
    typeof lng !== "number" ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180 ||
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    lat < -90 ||
    lat > 90
  ) {
    errors.push({
      field: "location.coordinates",
      code: "INVALID_LOCATION",
      message: "location.coordinates must have longitude in [-180, 180] and latitude in [-90, 90]",
    });
    return undefined;
  }

  return { type: "Point", coordinates: [lng, lat] };
}

function validateOpeningHours(
  value: unknown,
  errors: ApiErrorDetail[],
): OpeningHours | undefined {
  if (!isPlainObject(value)) {
    errors.push({
      field: "openingHours",
      code: "INVALID_OPENING_HOURS",
      message: "openingHours must be an object keyed by weekday",
    });
    return undefined;
  }

  const normalized: OpeningHours = {};
  for (const [day, range] of Object.entries(value)) {
    if (!WEEKDAY_SET.has(day)) {
      errors.push({
        field: `openingHours.${day}`,
        code: "INVALID_OPENING_HOURS",
        message: `Invalid weekday '${day}' in openingHours`,
      });
      return undefined;
    }

    if (range === null) {
      normalized[day as Weekday] = null;
      continue;
    }

    if (!isPlainObject(range)) {
      errors.push({
        field: `openingHours.${day}`,
        code: "INVALID_OPENING_HOURS",
        message: `openingHours.${day} must be { open, close } or null`,
      });
      return undefined;
    }

    for (const key of Object.keys(range)) {
      if (key !== "open" && key !== "close") {
        errors.push({
          field: `openingHours.${day}.${key}`,
          code: "INVALID_OPENING_HOURS",
          message: `Unexpected key '${key}' in openingHours.${day}`,
        });
        return undefined;
      }
    }

    if (
      typeof range.open !== "string" ||
      !TIME_REGEX.test(range.open) ||
      typeof range.close !== "string" ||
      !TIME_REGEX.test(range.close)
    ) {
      errors.push({
        field: `openingHours.${day}`,
        code: "INVALID_OPENING_HOURS",
        message: `openingHours.${day} open and close must be in 24-hour HH:MM format`,
      });
      return undefined;
    }

    if (range.close <= range.open) {
      errors.push({
        field: `openingHours.${day}`,
        code: "INVALID_OPENING_HOURS",
        message: `openingHours.${day}.close must be later than open`,
      });
      return undefined;
    }

    normalized[day as Weekday] = { open: range.open, close: range.close };
  }

  return normalized;
}

export function validateClinicIdParam(rawId: unknown): ObjectId {
  if (typeof rawId !== "string" || !OBJECT_ID_HEX_PATTERN.test(rawId)) {
    throw ApiError.badRequest("Invalid clinic ID format", [
      {
        field: "id",
        code: "INVALID_OBJECT_ID",
        message: "id must be a valid 24-character hex ObjectId",
      },
    ]);
  }
  return new ObjectId(rawId);
}

export function validateCreateClinicInput(body: unknown): CreateClinicPayload {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!EDITABLE_CLINIC_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' is not allowed`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Clinic payload contains disallowed fields", errors);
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

  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (address.length === 0 || address.length > ADDRESS_MAX_LENGTH) {
    errors.push({
      field: "address",
      code: "INVALID_ADDRESS",
      message: `address is required and must be between 1 and ${ADDRESS_MAX_LENGTH} characters`,
    });
  }

  const description = validateOptionalNullableString(
    body.description,
    "description",
    DESCRIPTION_MAX_LENGTH,
    errors,
  );
  const logo = validateOptionalNullableString(body.logo, "logo", URL_MAX_LENGTH, errors);
  const images =
    body.images === undefined
      ? []
      : validateStringArray(body.images, "images", MAX_IMAGES, URL_MAX_LENGTH, errors);

  const email = validateOptionalNullableString(body.email, "email", EMAIL_MAX_LENGTH, errors);
  const normalizedEmail = email ? email.toLowerCase() : email;
  if (normalizedEmail && !EMAIL_REGEX.test(normalizedEmail)) {
    errors.push({
      field: "email",
      code: "INVALID_EMAIL",
      message: "email must be a valid email address",
    });
  }

  const phone = validateOptionalNullableString(body.phone, "phone", PHONE_MAX_LENGTH, errors);
  if (phone && !PHONE_REGEX.test(phone)) {
    errors.push({
      field: "phone",
      code: "INVALID_PHONE",
      message: "phone must be a valid contact phone number",
    });
  }

  const city = validateOptionalNullableString(body.city, "city", LOCALITY_MAX_LENGTH, errors);
  const state = validateOptionalNullableString(body.state, "state", LOCALITY_MAX_LENGTH, errors);
  const country = validateOptionalNullableString(
    body.country,
    "country",
    LOCALITY_MAX_LENGTH,
    errors,
  );
  const postalCode = validateOptionalNullableString(
    body.postalCode,
    "postalCode",
    POSTAL_CODE_MAX_LENGTH,
    errors,
  );
  const location = validateLocation(body.location, errors);
  const facilities =
    body.facilities === undefined
      ? []
      : validateStringArray(
          body.facilities,
          "facilities",
          MAX_FACILITIES,
          FACILITY_MAX_LENGTH,
          errors,
        );
  const openingHours =
    body.openingHours === undefined ? {} : validateOpeningHours(body.openingHours, errors);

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

  if (errors.length > 0) {
    throw ApiError.badRequest("Clinic validation failed", errors);
  }

  return {
    name,
    slug,
    description: description ?? null,
    logo: logo ?? null,
    images: images ?? [],
    email: normalizedEmail ?? null,
    phone: phone ?? null,
    address,
    city: city ?? null,
    state: state ?? null,
    country: country ?? null,
    postalCode: postalCode ?? null,
    location: location ?? null,
    facilities: facilities ?? [],
    openingHours: openingHours ?? {},
    isActive,
  };
}

export function validateUpdateClinicInput(body: unknown): UpdateClinicPayload {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!EDITABLE_CLINIC_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' cannot be modified`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Clinic update contains disallowed fields", errors);
  }

  const update: UpdateClinicPayload = {};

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

  if (body.address !== undefined) {
    const trimmed = typeof body.address === "string" ? body.address.trim() : "";
    if (trimmed.length === 0 || trimmed.length > ADDRESS_MAX_LENGTH) {
      errors.push({
        field: "address",
        code: "INVALID_ADDRESS",
        message: `address must be between 1 and ${ADDRESS_MAX_LENGTH} characters`,
      });
    } else {
      update.address = trimmed;
    }
  }

  const description = validateOptionalNullableString(
    body.description,
    "description",
    DESCRIPTION_MAX_LENGTH,
    errors,
  );
  if (description !== undefined) update.description = description;

  const logo = validateOptionalNullableString(body.logo, "logo", URL_MAX_LENGTH, errors);
  if (logo !== undefined) update.logo = logo;

  if (body.images !== undefined) {
    const images = validateStringArray(
      body.images,
      "images",
      MAX_IMAGES,
      URL_MAX_LENGTH,
      errors,
    );
    if (images !== undefined) update.images = images;
  }

  const email = validateOptionalNullableString(body.email, "email", EMAIL_MAX_LENGTH, errors);
  if (email !== undefined) {
    const normalizedEmail = email ? email.toLowerCase() : null;
    if (normalizedEmail && !EMAIL_REGEX.test(normalizedEmail)) {
      errors.push({
        field: "email",
        code: "INVALID_EMAIL",
        message: "email must be a valid email address",
      });
    } else {
      update.email = normalizedEmail;
    }
  }

  const phone = validateOptionalNullableString(body.phone, "phone", PHONE_MAX_LENGTH, errors);
  if (phone !== undefined) {
    if (phone && !PHONE_REGEX.test(phone)) {
      errors.push({
        field: "phone",
        code: "INVALID_PHONE",
        message: "phone must be a valid contact phone number",
      });
    } else {
      update.phone = phone;
    }
  }

  const city = validateOptionalNullableString(body.city, "city", LOCALITY_MAX_LENGTH, errors);
  if (city !== undefined) update.city = city;

  const state = validateOptionalNullableString(body.state, "state", LOCALITY_MAX_LENGTH, errors);
  if (state !== undefined) update.state = state;

  const country = validateOptionalNullableString(
    body.country,
    "country",
    LOCALITY_MAX_LENGTH,
    errors,
  );
  if (country !== undefined) update.country = country;

  const postalCode = validateOptionalNullableString(
    body.postalCode,
    "postalCode",
    POSTAL_CODE_MAX_LENGTH,
    errors,
  );
  if (postalCode !== undefined) update.postalCode = postalCode;

  const location = validateLocation(body.location, errors);
  if (location !== undefined) update.location = location;

  if (body.facilities !== undefined) {
    const facilities = validateStringArray(
      body.facilities,
      "facilities",
      MAX_FACILITIES,
      FACILITY_MAX_LENGTH,
      errors,
    );
    if (facilities !== undefined) update.facilities = facilities;
  }

  if (body.openingHours !== undefined) {
    const openingHours = validateOpeningHours(body.openingHours, errors);
    if (openingHours !== undefined) update.openingHours = openingHours;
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

  if (errors.length > 0) {
    throw ApiError.badRequest("Clinic validation failed", errors);
  }

  if (Object.keys(update).length === 0) {
    throw ApiError.badRequest("At least one editable field must be provided", [
      { code: "EMPTY_UPDATE", message: "Provide at least one clinic field to update" },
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

export function validateListClinicsQuery(
  query: Record<string, unknown>,
): ListClinicsQuery {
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

  let city: string | undefined;
  if (query.city !== undefined) {
    if (typeof query.city !== "string") {
      throw ApiError.badRequest("Invalid city query parameter", [
        { field: "city", code: "INVALID_QUERY_PARAM", message: "city must be a string" },
      ]);
    }
    const trimmed = query.city.trim();
    if (trimmed.length > LOCALITY_MAX_LENGTH) {
      throw ApiError.badRequest("Invalid city query parameter", [
        {
          field: "city",
          code: "INVALID_QUERY_PARAM",
          message: `city must not exceed ${LOCALITY_MAX_LENGTH} characters`,
        },
      ]);
    }
    if (trimmed.length > 0) {
      city = trimmed;
    }
  }

  return { page, limit, search, city };
}
