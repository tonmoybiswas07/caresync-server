import { isDeepStrictEqual } from "node:util";
import { ObjectId, type Collection, type Db, type Document } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { getClinicCollection } from "../clinic/clinic.model.js";
import { getUserCollection } from "../user/user.model.js";
import {
  DOCTOR_DEFAULT_AVERAGE_RATING,
  DOCTOR_DEFAULT_IS_AVAILABLE,
  DOCTOR_DEFAULT_TOTAL_REVIEWS,
  DOCTOR_DEFAULT_VERIFICATION_STATUS,
  DOCTOR_PROFILE_COLLECTION_NAME,
  doctorProfileCollectionValidator,
  doctorProfileIndexes,
  type CreateDoctorProfileInput,
  type DoctorProfileDocument,
} from "./doctor-profile.schema.js";

export {
  DOCTOR_DEFAULT_AVERAGE_RATING,
  DOCTOR_DEFAULT_IS_AVAILABLE,
  DOCTOR_DEFAULT_TOTAL_REVIEWS,
  DOCTOR_DEFAULT_VERIFICATION_STATUS,
  DOCTOR_PROFILE_COLLECTION_NAME,
  DOCTOR_VERIFICATION_STATUSES,
  doctorProfileCollectionValidator,
  doctorProfileIndexes,
} from "./doctor-profile.schema.js";
export type {
  CreateDoctorProfileInput,
  DoctorProfileDocument,
  DoctorVerificationStatus,
} from "./doctor-profile.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;

export const DOCTOR_PROFILE_VALIDATION_ERROR_CODES = [
  "INVALID_USER_ID",
  "USER_NOT_FOUND",
  "INVALID_DOCTOR_ROLE",
  "DOCTOR_PROFILE_ALREADY_EXISTS",
] as const;
export type DoctorProfileValidationErrorCode =
  (typeof DOCTOR_PROFILE_VALIDATION_ERROR_CODES)[number];

/** Error thrown when a doctor profile owner fails relationship validation. */
export class DoctorProfileValidationError extends Error {
  readonly code: DoctorProfileValidationErrorCode;
  readonly field: "userId";

  constructor(code: DoctorProfileValidationErrorCode, message: string) {
    super(message);
    this.name = "DoctorProfileValidationError";
    this.code = code;
    this.field = "userId";
  }
}

export const DOCTOR_CLINIC_ERROR_CODES = [
  "INVALID_DOCTOR_PROFILE_ID",
  "INVALID_CLINIC_IDS",
  "INVALID_CLINIC_ID",
  "DUPLICATE_CLINIC_ID",
  "CLINIC_NOT_FOUND",
  "CLINIC_INACTIVE",
] as const;
export type DoctorClinicErrorCode = (typeof DOCTOR_CLINIC_ERROR_CODES)[number];

/** Error thrown when a doctor profile is linked to invalid or inactive clinics. */
export class DoctorClinicError extends Error {
  readonly code: DoctorClinicErrorCode;
  readonly clinicIds: ObjectId[];

  constructor(
    code: DoctorClinicErrorCode,
    message: string,
    clinicIds: readonly ObjectId[] = [],
  ) {
    super(message);
    this.name = "DoctorClinicError";
    this.code = code;
    this.clinicIds = [...clinicIds];
  }
}

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the DoctorProfile model.",
    );
  }
  return db;
}

function hasMongoErrorCode(error: unknown, code: number): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "number" &&
    error.code === code
  );
}

function formatClinicIds(clinicIds: readonly ObjectId[]): string {
  return clinicIds.map((clinicId) => clinicId.toHexString()).join(", ");
}

function validateUserId(value: unknown): ObjectId {
  if (!(value instanceof ObjectId)) {
    throw new DoctorProfileValidationError(
      "INVALID_USER_ID",
      "userId must be a valid MongoDB ObjectId.",
    );
  }
  return value;
}

/**
 * A doctor profile can only belong to an existing User with the operator role.
 * There is no separate "doctor" role in the user schema.
 */
async function validateDoctorOwner(userId: ObjectId, database: Db): Promise<void> {
  const user = await getUserCollection(database).findOne(
    { _id: userId },
    { projection: { _id: 1, role: 1 } },
  );

  if (!user) {
    throw new DoctorProfileValidationError(
      "USER_NOT_FOUND",
      "userId does not reference an existing User.",
    );
  }
  if (user.role !== "operator") {
    throw new DoctorProfileValidationError(
      "INVALID_DOCTOR_ROLE",
      "Doctor profiles can only be created for users with the operator role.",
    );
  }
}

async function assertDoctorProfileDoesNotExist(
  userId: ObjectId,
  database: Db,
): Promise<void> {
  const existingProfile = await getDoctorProfileCollection(database).findOne(
    { userId },
    { projection: { _id: 1 } },
  );

  if (existingProfile) {
    throw new DoctorProfileValidationError(
      "DOCTOR_PROFILE_ALREADY_EXISTS",
      "A doctor profile already exists for this user.",
    );
  }
}

export type DoctorClinicAssignmentIssue =
  | "CLINIC_NOT_FOUND"
  | "CLINIC_INACTIVE"
  | "CLINIC_NOT_ASSIGNED";

/**
 * Reusable doctor-clinic relationship check for slot and appointment helpers.
 * Verifies that the clinic exists, is active, and is present in the doctor
 * profile's clinicIds. Returns null when the assignment is valid.
 */
export async function checkDoctorClinicAssignment(
  doctorProfile: Pick<DoctorProfileDocument, "clinicIds">,
  clinicId: ObjectId,
  database?: Db,
): Promise<DoctorClinicAssignmentIssue | null> {
  const db = resolveDatabase(database);
  const clinic = await getClinicCollection(db).findOne(
    { _id: clinicId },
    { projection: { _id: 1, isActive: 1 } },
  );

  if (!clinic) {
    return "CLINIC_NOT_FOUND";
  }
  if (!clinic.isActive) {
    return "CLINIC_INACTIVE";
  }
  if (
    !doctorProfile.clinicIds.some((assignedClinicId) =>
      assignedClinicId.equals(clinicId),
    )
  ) {
    return "CLINIC_NOT_ASSIGNED";
  }
  return null;
}

/**
 * Validates clinic references without querying the clinics collection when
 * the list is empty or already fails a local check. Non-empty lists are
 * resolved in one $in query, which verifies existence and active status.
 */
export async function validateClinicIds(
  clinicIds: readonly ObjectId[],
  database: Db,
): Promise<ObjectId[]> {
  if (!Array.isArray(clinicIds)) {
    throw new DoctorClinicError(
      "INVALID_CLINIC_IDS",
      "clinicIds must be an array of MongoDB ObjectIds.",
    );
  }

  const invalidIndexes: number[] = [];
  const seenIds = new Set<string>();
  const duplicateIds: ObjectId[] = [];
  const seenDuplicateIds = new Set<string>();

  for (const [index, clinicId] of clinicIds.entries()) {
    if (!(clinicId instanceof ObjectId)) {
      invalidIndexes.push(index);
      continue;
    }

    const hex = clinicId.toHexString();
    if (seenIds.has(hex)) {
      if (!seenDuplicateIds.has(hex)) {
        seenDuplicateIds.add(hex);
        duplicateIds.push(clinicId);
      }
      continue;
    }
    seenIds.add(hex);
  }

  if (invalidIndexes.length > 0) {
    throw new DoctorClinicError(
      "INVALID_CLINIC_ID",
      `clinicIds must contain only MongoDB ObjectId instances; invalid at index ${invalidIndexes.join(", ")}.`,
    );
  }

  if (duplicateIds.length > 0) {
    throw new DoctorClinicError(
      "DUPLICATE_CLINIC_ID",
      `Duplicate clinic references are not allowed: ${formatClinicIds(duplicateIds)}.`,
      duplicateIds,
    );
  }

  if (clinicIds.length === 0) {
    return [];
  }

  const clinics = await getClinicCollection(database)
    .find(
      { _id: { $in: [...clinicIds] } },
      { projection: { _id: 1, isActive: 1 } },
    )
    .toArray();

  const foundIds = new Set<string>();
  const activeIds = new Set<string>();
  for (const clinic of clinics) {
    const hex = clinic._id.toHexString();
    foundIds.add(hex);
    if (clinic.isActive) {
      activeIds.add(hex);
    }
  }

  const notFoundIds = clinicIds.filter((clinicId) => !foundIds.has(clinicId.toHexString()));
  if (notFoundIds.length > 0) {
    throw new DoctorClinicError(
      "CLINIC_NOT_FOUND",
      `Clinic reference(s) not found: ${formatClinicIds(notFoundIds)}.`,
      notFoundIds,
    );
  }

  const inactiveIds = clinicIds.filter((clinicId) => !activeIds.has(clinicId.toHexString()));
  if (inactiveIds.length > 0) {
    throw new DoctorClinicError(
      "CLINIC_INACTIVE",
      `Only active clinics can be assigned to a doctor profile; inactive clinic(s): ${formatClinicIds(inactiveIds)}.`,
      inactiveIds,
    );
  }

  return [...clinicIds];
}

async function ensureDoctorProfileCollection(database: Db): Promise<void> {
  const existing = await database
    .listCollections({ name: DOCTOR_PROFILE_COLLECTION_NAME }, { nameOnly: false })
    .next();

  if (!existing) {
    try {
      await database.createCollection<DoctorProfileDocument>(DOCTOR_PROFILE_COLLECTION_NAME, {
        validator: doctorProfileCollectionValidator,
        validationLevel: "strict",
        validationAction: "error",
      });
    } catch (error) {
      // Another process may have created the collection between the check and createCollection().
      if (!hasMongoErrorCode(error, NAMESPACE_EXISTS_ERROR_CODE)) {
        throw error;
      }
    }
    return;
  }

  const options = existing.options as
    | {
        validator?: Document;
        validationLevel?: string;
        validationAction?: string;
      }
    | undefined;

  const hasCurrentValidator =
    isDeepStrictEqual(options?.validator, doctorProfileCollectionValidator) &&
    options?.validationLevel === "strict" &&
    options?.validationAction === "error";

  if (!hasCurrentValidator) {
    // Keep existing collections in sync with the model's current JSON Schema.
    await database.command({
      collMod: DOCTOR_PROFILE_COLLECTION_NAME,
      validator: doctorProfileCollectionValidator,
      validationLevel: "strict",
      validationAction: "error",
    });
  }
}

export function getDoctorProfileCollection(database?: Db): Collection<DoctorProfileDocument> {
  return resolveDatabase(database).collection<DoctorProfileDocument>(DOCTOR_PROFILE_COLLECTION_NAME);
}

/**
 * Creates the doctorProfiles collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializeDoctorProfileModel(
  database?: Db,
): Promise<Collection<DoctorProfileDocument>> {
  const db = resolveDatabase(database);
  await ensureDoctorProfileCollection(db);

  const collection = getDoctorProfileCollection(db);
  await collection.createIndexes(doctorProfileIndexes);
  return collection;
}

/**
 * Inserts a new doctor profile with trimmed text fields, defaults and timestamps.
 * userId must reference an existing User with the operator role, and a user may
 * have only one doctor profile. clinicIds must reference existing active clinics
 * and contain no duplicates. The unique userId_1 index remains the final guard
 * against a second profile for the same user (MongoDB error code 11000).
 */
export async function createDoctorProfile(
  input: CreateDoctorProfileInput,
  database?: Db,
): Promise<DoctorProfileDocument> {
  const db = resolveDatabase(database);
  const userId = validateUserId(input.userId);
  await validateDoctorOwner(userId, db);
  await assertDoctorProfileDoesNotExist(userId, db);
  const clinicIds = await validateClinicIds(input.clinicIds ?? [], db);
  const now = new Date();

  const profile: DoctorProfileDocument = {
    _id: new ObjectId(),
    userId,
    professionalTitle: input.professionalTitle.trim(),
    specialization: input.specialization.trim(),
    qualifications: input.qualifications.map((qualification) => qualification.trim()),
    experienceYears: input.experienceYears,
    consultationFee: input.consultationFee,
    bio: input.bio.trim(),
    languages: input.languages.map((language) => language.trim()),
    clinicIds,
    licenseNumber: input.licenseNumber.trim(),
    licenseDocuments: input.licenseDocuments.map((document) => document.trim()),
    verificationStatus: input.verificationStatus ?? DOCTOR_DEFAULT_VERIFICATION_STATUS,
    averageRating: input.averageRating ?? DOCTOR_DEFAULT_AVERAGE_RATING,
    totalReviews: input.totalReviews ?? DOCTOR_DEFAULT_TOTAL_REVIEWS,
    isAvailable: input.isAvailable ?? DOCTOR_DEFAULT_IS_AVAILABLE,
    createdAt: now,
    updatedAt: now,
  };

  await getDoctorProfileCollection(db).insertOne(profile);
  return profile;
}

/**
 * Replaces the clinics assigned to a doctor profile in a single atomic update.
 * All clinicIds must reference existing active clinics without duplicates.
 * Returns the updated profile, or null when the doctor profile does not exist.
 */
export async function updateDoctorProfileClinicIds(
  doctorProfileId: ObjectId,
  clinicIds: readonly ObjectId[],
  database?: Db,
): Promise<DoctorProfileDocument | null> {
  const db = resolveDatabase(database);
  if (!(doctorProfileId instanceof ObjectId)) {
    throw new DoctorClinicError(
      "INVALID_DOCTOR_PROFILE_ID",
      "doctorProfileId must be a valid MongoDB ObjectId.",
    );
  }

  const validatedClinicIds = await validateClinicIds(clinicIds, db);
  return getDoctorProfileCollection(db).findOneAndUpdate(
    { _id: doctorProfileId },
    {
      $set: {
        clinicIds: validatedClinicIds,
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
}
