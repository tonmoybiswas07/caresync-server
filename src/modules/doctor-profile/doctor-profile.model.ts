import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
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

async function ensureDoctorProfileCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: DOCTOR_PROFILE_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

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
 * The unique userId_1 index rejects a second profile for the same user (MongoDB error code 11000).
 */
export async function createDoctorProfile(
  input: CreateDoctorProfileInput,
  database?: Db,
): Promise<DoctorProfileDocument> {
  const now = new Date();

  const profile: DoctorProfileDocument = {
    _id: new ObjectId(),
    userId: input.userId,
    professionalTitle: input.professionalTitle.trim(),
    specialization: input.specialization.trim(),
    qualifications: input.qualifications.map((qualification) => qualification.trim()),
    experienceYears: input.experienceYears,
    consultationFee: input.consultationFee,
    bio: input.bio.trim(),
    languages: input.languages.map((language) => language.trim()),
    clinicIds: input.clinicIds ? [...input.clinicIds] : [],
    licenseNumber: input.licenseNumber.trim(),
    licenseDocuments: input.licenseDocuments.map((document) => document.trim()),
    verificationStatus: input.verificationStatus ?? DOCTOR_DEFAULT_VERIFICATION_STATUS,
    averageRating: input.averageRating ?? DOCTOR_DEFAULT_AVERAGE_RATING,
    totalReviews: input.totalReviews ?? DOCTOR_DEFAULT_TOTAL_REVIEWS,
    isAvailable: input.isAvailable ?? DOCTOR_DEFAULT_IS_AVAILABLE,
    createdAt: now,
    updatedAt: now,
  };

  await getDoctorProfileCollection(database).insertOne(profile);
  return profile;
}
