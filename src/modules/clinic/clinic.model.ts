import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import {
  CLINIC_COLLECTION_NAME,
  CLINIC_DEFAULT_IS_ACTIVE,
  clinicCollectionValidator,
  clinicIndexes,
  type ClinicDocument,
  type CreateClinicInput,
  type GeoPoint,
} from "./clinic.schema.js";

export {
  CLINIC_COLLECTION_NAME,
  CLINIC_DEFAULT_IS_ACTIVE,
  WEEKDAYS,
  clinicCollectionValidator,
  clinicIndexes,
} from "./clinic.schema.js";
export type {
  ClinicDocument,
  CreateClinicInput,
  GeoPoint,
  OpeningHours,
  OpeningHoursRange,
  Weekday,
} from "./clinic.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Clinic model.",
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

function normalizeOptionalText(value?: string | null): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeLocation(location?: GeoPoint | null): GeoPoint | null {
  if (!location) {
    return null;
  }

  const [longitude, latitude] = location.coordinates;
  return {
    type: "Point",
    coordinates: [longitude, latitude],
  };
}

async function ensureClinicCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: CLINIC_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

  try {
    await database.createCollection<ClinicDocument>(CLINIC_COLLECTION_NAME, {
      validator: clinicCollectionValidator,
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

export function getClinicCollection(database?: Db): Collection<ClinicDocument> {
  return resolveDatabase(database).collection<ClinicDocument>(CLINIC_COLLECTION_NAME);
}

/**
 * Creates the clinics collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializeClinicModel(database?: Db): Promise<Collection<ClinicDocument>> {
  const db = resolveDatabase(database);
  await ensureClinicCollection(db);

  const collection = getClinicCollection(db);
  await collection.createIndexes(clinicIndexes);
  return collection;
}

/**
 * Inserts a new clinic with trimmed text fields, defaults and timestamps.
 * Empty optional strings are stored as null. A duplicate slug is rejected
 * by the unique slug_1 index (MongoDB error code 11000).
 */
export async function createClinic(
  input: CreateClinicInput,
  database?: Db,
): Promise<ClinicDocument> {
  const now = new Date();

  const clinic: ClinicDocument = {
    _id: new ObjectId(),
    name: input.name.trim(),
    slug: input.slug.trim().toLowerCase(),
    description: normalizeOptionalText(input.description),
    logo: normalizeOptionalText(input.logo),
    images: input.images ? input.images.map((image) => image.trim()) : [],
    email: normalizeOptionalText(input.email)?.toLowerCase() ?? null,
    phone: normalizeOptionalText(input.phone),
    address: input.address.trim(),
    city: normalizeOptionalText(input.city),
    state: normalizeOptionalText(input.state),
    country: normalizeOptionalText(input.country),
    postalCode: normalizeOptionalText(input.postalCode),
    location: normalizeLocation(input.location),
    facilities: input.facilities ? input.facilities.map((facility) => facility.trim()) : [],
    openingHours: input.openingHours ? { ...input.openingHours } : {},
    isActive: input.isActive ?? CLINIC_DEFAULT_IS_ACTIVE,
    createdAt: now,
    updatedAt: now,
  };

  await getClinicCollection(database).insertOne(clinic);
  return clinic;
}
