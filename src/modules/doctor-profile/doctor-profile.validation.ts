import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";
import {
  DOCTOR_VERIFICATION_STATUSES,
  type DoctorVerificationStatus,
} from "./doctor-profile.schema.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const PROFESSIONAL_TITLE_MAX_LENGTH = 120;
const SPECIALIZATION_MAX_LENGTH = 120;
const QUALIFICATION_MAX_LENGTH = 200;
const MAX_QUALIFICATIONS = 20;
const BIO_MAX_LENGTH = 2000;
const LANGUAGE_MAX_LENGTH = 60;
const MAX_LANGUAGES = 20;
const MAX_CLINIC_IDS = 50;
const LICENSE_NUMBER_MAX_LENGTH = 100;
const LICENSE_DOCUMENT_MAX_LENGTH = 2048;
const MAX_LICENSE_DOCUMENTS = 10;
const MAX_EXPERIENCE_YEARS = 80;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const EDITABLE_PROFILE_KEYS = new Set([
  "professionalTitle",
  "specialization",
  "qualifications",
  "experienceYears",
  "consultationFee",
  "bio",
  "languages",
  "clinicIds",
  "licenseNumber",
  "licenseDocuments",
]);

const REQUIRED_CREATE_KEYS = [
  "professionalTitle",
  "specialization",
  "qualifications",
  "experienceYears",
  "consultationFee",
  "bio",
  "languages",
  "licenseNumber",
  "licenseDocuments",
] as const;

export interface CreateMyDoctorProfileInput {
  professionalTitle: string;
  specialization: string;
  qualifications: string[];
  experienceYears: number;
  consultationFee: number;
  bio: string;
  languages: string[];
  clinicIds: ObjectId[];
  licenseNumber: string;
  licenseDocuments: string[];
}

export interface UpdateMyDoctorProfileInput {
  professionalTitle?: string;
  specialization?: string;
  qualifications?: string[];
  experienceYears?: number;
  consultationFee?: number;
  bio?: string;
  languages?: string[];
  clinicIds?: ObjectId[];
  licenseNumber?: string;
  licenseDocuments?: string[];
}

export interface ListDoctorProfilesQuery {
  page: number;
  limit: number;
  verificationStatus?: DoctorVerificationStatus;
  specialization?: string;
}

export interface UpdateDoctorVerificationInput {
  verificationStatus: "approved" | "rejected";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateRequiredString(
  value: unknown,
  field: string,
  maxLength: number,
  errors: ApiErrorDetail[],
): string | undefined {
  if (typeof value !== "string") {
    errors.push({
      field,
      code: "INVALID_STRING",
      message: `${field} must be a non-empty string (max ${maxLength} characters)`,
    });
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    errors.push({
      field,
      code: "INVALID_STRING",
      message: `${field} must be between 1 and ${maxLength} characters`,
    });
    return undefined;
  }
  return trimmed;
}

function validateBioString(
  value: unknown,
  errors: ApiErrorDetail[],
): string | undefined {
  if (typeof value !== "string") {
    errors.push({
      field: "bio",
      code: "INVALID_STRING",
      message: `bio must be a string (max ${BIO_MAX_LENGTH} characters)`,
    });
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length > BIO_MAX_LENGTH) {
    errors.push({
      field: "bio",
      code: "INVALID_STRING",
      message: `bio must not exceed ${BIO_MAX_LENGTH} characters`,
    });
    return undefined;
  }
  return trimmed;
}

function validateStringArray(
  value: unknown,
  field: string,
  minItems: number,
  maxItems: number,
  maxItemLength: number,
  errors: ApiErrorDetail[],
): string[] | undefined {
  if (!Array.isArray(value) || value.length < minItems || value.length > maxItems) {
    errors.push({
      field,
      code: "INVALID_ARRAY",
      message: `${field} must be an array with ${minItems} to ${maxItems} entries`,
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

function validateClinicIdsInput(
  value: unknown,
  errors: ApiErrorDetail[],
): ObjectId[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_CLINIC_IDS) {
    errors.push({
      field: "clinicIds",
      code: "INVALID_CLINIC_IDS",
      message: `clinicIds must be an array of up to ${MAX_CLINIC_IDS} clinic ObjectIds`,
    });
    return undefined;
  }

  const result: ObjectId[] = [];
  const seen = new Set<string>();
  for (const [index, item] of value.entries()) {
    if (typeof item !== "string" || !OBJECT_ID_HEX_PATTERN.test(item)) {
      errors.push({
        field: `clinicIds[${index}]`,
        code: "INVALID_CLINIC_ID",
        message: `clinicIds[${index}] must be a valid 24-character hex ObjectId`,
      });
      return undefined;
    }
    if (seen.has(item)) {
      errors.push({
        field: "clinicIds",
        code: "DUPLICATE_CLINIC_ID",
        message: "Duplicate clinicIds are not allowed",
      });
      return undefined;
    }
    seen.add(item);
    result.push(new ObjectId(item));
  }
  return result;
}

function validateNumberField(
  value: unknown,
  field: string,
  min: number,
  max: number | undefined,
  errors: ApiErrorDetail[],
): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    (max !== undefined && value > max)
  ) {
    errors.push({
      field,
      code: "INVALID_NUMBER",
      message:
        max !== undefined
          ? `${field} must be a finite number between ${min} and ${max}`
          : `${field} must be a finite number >= ${min}`,
    });
    return undefined;
  }
  return value;
}

function rejectDisallowedKeys(
  body: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  errors: ApiErrorDetail[],
): void {
  for (const key of Object.keys(body)) {
    if (!allowedKeys.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' is not allowed in this request`,
      });
    }
  }
}

export function validateDoctorProfileIdParam(rawId: unknown): ObjectId {
  if (typeof rawId !== "string" || !OBJECT_ID_HEX_PATTERN.test(rawId)) {
    throw ApiError.badRequest("Invalid doctor profile ID format", [
      {
        field: "id",
        code: "INVALID_OBJECT_ID",
        message: "id must be a valid 24-character hex ObjectId",
      },
    ]);
  }
  return new ObjectId(rawId);
}

export function validateCreateMyDoctorProfileInput(
  body: unknown,
): CreateMyDoctorProfileInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  rejectDisallowedKeys(body, EDITABLE_PROFILE_KEYS, errors);
  if (errors.length > 0) {
    throw ApiError.badRequest("Doctor profile payload contains disallowed fields", errors);
  }

  for (const requiredKey of REQUIRED_CREATE_KEYS) {
    if (body[requiredKey] === undefined) {
      errors.push({
        field: requiredKey,
        code: "MISSING_REQUIRED_FIELD",
        message: `${requiredKey} is required`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Doctor profile validation failed", errors);
  }

  const professionalTitle = validateRequiredString(
    body.professionalTitle,
    "professionalTitle",
    PROFESSIONAL_TITLE_MAX_LENGTH,
    errors,
  );
  const specialization = validateRequiredString(
    body.specialization,
    "specialization",
    SPECIALIZATION_MAX_LENGTH,
    errors,
  );
  const qualifications = validateStringArray(
    body.qualifications,
    "qualifications",
    1,
    MAX_QUALIFICATIONS,
    QUALIFICATION_MAX_LENGTH,
    errors,
  );
  const experienceYears = validateNumberField(
    body.experienceYears,
    "experienceYears",
    0,
    MAX_EXPERIENCE_YEARS,
    errors,
  );
  const consultationFee = validateNumberField(
    body.consultationFee,
    "consultationFee",
    0,
    undefined,
    errors,
  );
  const bio = validateBioString(body.bio, errors);
  const languages = validateStringArray(
    body.languages,
    "languages",
    1,
    MAX_LANGUAGES,
    LANGUAGE_MAX_LENGTH,
    errors,
  );
  const clinicIds =
    body.clinicIds === undefined
      ? []
      : validateClinicIdsInput(body.clinicIds, errors);
  const licenseNumber = validateRequiredString(
    body.licenseNumber,
    "licenseNumber",
    LICENSE_NUMBER_MAX_LENGTH,
    errors,
  );
  const licenseDocuments = validateStringArray(
    body.licenseDocuments,
    "licenseDocuments",
    1,
    MAX_LICENSE_DOCUMENTS,
    LICENSE_DOCUMENT_MAX_LENGTH,
    errors,
  );

  if (errors.length > 0) {
    throw ApiError.badRequest("Doctor profile validation failed", errors);
  }

  return {
    professionalTitle: professionalTitle!,
    specialization: specialization!,
    qualifications: qualifications!,
    experienceYears: experienceYears!,
    consultationFee: consultationFee!,
    bio: bio!,
    languages: languages!,
    clinicIds: clinicIds!,
    licenseNumber: licenseNumber!,
    licenseDocuments: licenseDocuments!,
  };
}

export function validateUpdateMyDoctorProfileInput(
  body: unknown,
): UpdateMyDoctorProfileInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  rejectDisallowedKeys(body, EDITABLE_PROFILE_KEYS, errors);
  if (errors.length > 0) {
    throw ApiError.badRequest("Doctor profile update contains disallowed fields", errors);
  }

  const update: UpdateMyDoctorProfileInput = {};

  if (body.professionalTitle !== undefined) {
    update.professionalTitle = validateRequiredString(
      body.professionalTitle,
      "professionalTitle",
      PROFESSIONAL_TITLE_MAX_LENGTH,
      errors,
    );
  }
  if (body.specialization !== undefined) {
    update.specialization = validateRequiredString(
      body.specialization,
      "specialization",
      SPECIALIZATION_MAX_LENGTH,
      errors,
    );
  }
  if (body.qualifications !== undefined) {
    update.qualifications = validateStringArray(
      body.qualifications,
      "qualifications",
      1,
      MAX_QUALIFICATIONS,
      QUALIFICATION_MAX_LENGTH,
      errors,
    );
  }
  if (body.experienceYears !== undefined) {
    update.experienceYears = validateNumberField(
      body.experienceYears,
      "experienceYears",
      0,
      MAX_EXPERIENCE_YEARS,
      errors,
    );
  }
  if (body.consultationFee !== undefined) {
    update.consultationFee = validateNumberField(
      body.consultationFee,
      "consultationFee",
      0,
      undefined,
      errors,
    );
  }
  if (body.bio !== undefined) {
    update.bio = validateBioString(body.bio, errors);
  }
  if (body.languages !== undefined) {
    update.languages = validateStringArray(
      body.languages,
      "languages",
      1,
      MAX_LANGUAGES,
      LANGUAGE_MAX_LENGTH,
      errors,
    );
  }
  if (body.clinicIds !== undefined) {
    update.clinicIds = validateClinicIdsInput(body.clinicIds, errors);
  }
  if (body.licenseNumber !== undefined) {
    update.licenseNumber = validateRequiredString(
      body.licenseNumber,
      "licenseNumber",
      LICENSE_NUMBER_MAX_LENGTH,
      errors,
    );
  }
  if (body.licenseDocuments !== undefined) {
    update.licenseDocuments = validateStringArray(
      body.licenseDocuments,
      "licenseDocuments",
      1,
      MAX_LICENSE_DOCUMENTS,
      LICENSE_DOCUMENT_MAX_LENGTH,
      errors,
    );
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Doctor profile validation failed", errors);
  }

  if (Object.keys(update).length === 0) {
    throw ApiError.badRequest("At least one editable field must be provided", [
      { code: "EMPTY_UPDATE", message: "Provide at least one profile field to update" },
    ]);
  }

  return update;
}

export function validateAvailabilityInput(body: unknown): { isAvailable: boolean } {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  rejectDisallowedKeys(body, new Set(["isAvailable"]), errors);
  if (errors.length > 0) {
    throw ApiError.badRequest("Availability update contains disallowed fields", errors);
  }

  if (typeof body.isAvailable !== "boolean") {
    throw ApiError.badRequest("Invalid availability value", [
      {
        field: "isAvailable",
        code: "INVALID_IS_AVAILABLE",
        message: "isAvailable must be a boolean",
      },
    ]);
  }

  return { isAvailable: body.isAvailable };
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

export function validateListDoctorProfilesQuery(
  query: Record<string, unknown>,
): ListDoctorProfilesQuery {
  const page = parsePositiveInt(query.page, "page", DEFAULT_PAGE);
  const limit = parsePositiveInt(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  let verificationStatus: DoctorVerificationStatus | undefined;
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
  if (query.specialization !== undefined) {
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
    if (trimmed.length > SPECIALIZATION_MAX_LENGTH) {
      throw ApiError.badRequest("Invalid specialization query parameter", [
        {
          field: "specialization",
          code: "INVALID_QUERY_PARAM",
          message: `specialization must not exceed ${SPECIALIZATION_MAX_LENGTH} characters`,
        },
      ]);
    }
    if (trimmed.length > 0) {
      specialization = trimmed;
    }
  }

  return { page, limit, verificationStatus, specialization };
}

export function validateVerificationUpdateInput(
  body: unknown,
): UpdateDoctorVerificationInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  rejectDisallowedKeys(body, new Set(["verificationStatus"]), errors);
  if (errors.length > 0) {
    throw ApiError.badRequest("Verification update contains disallowed fields", errors);
  }

  if (body.verificationStatus !== "approved" && body.verificationStatus !== "rejected") {
    throw ApiError.badRequest("Invalid verificationStatus", [
      {
        field: "verificationStatus",
        code: "INVALID_VERIFICATION_STATUS",
        message: "verificationStatus must be either 'approved' or 'rejected'",
      },
    ]);
  }

  return { verificationStatus: body.verificationStatus };
}
