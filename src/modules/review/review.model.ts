import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { getAppointmentCollection } from "../appointment/appointment.model.js";
import {
  REVIEW_COLLECTION_NAME,
  REVIEW_COMMENT_MAX_LENGTH,
  REVIEW_DEFAULT_IS_VISIBLE,
  REVIEW_MAX_RATING,
  REVIEW_MIN_RATING,
  reviewCollectionValidator,
  reviewIndexes,
  type CreateReviewInput,
  type ReviewDocument,
} from "./review.schema.js";

export {
  REVIEW_COLLECTION_NAME,
  REVIEW_COMMENT_MAX_LENGTH,
  REVIEW_DEFAULT_IS_VISIBLE,
  REVIEW_MAX_RATING,
  REVIEW_MIN_RATING,
  reviewCollectionValidator,
  reviewIndexes,
} from "./review.schema.js";
export type { CreateReviewInput, ReviewDocument } from "./review.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;

export const REVIEW_VALIDATION_ERROR_CODES = [
  "INVALID_APPOINTMENT_ID",
  "INVALID_PATIENT_ID",
  "INVALID_DOCTOR_ID",
  "INVALID_RATING",
  "INVALID_COMMENT",
  "INVALID_IS_VISIBLE",
  "APPOINTMENT_NOT_FOUND",
  "APPOINTMENT_NOT_COMPLETED",
] as const;
export type ReviewValidationErrorCode = (typeof REVIEW_VALIDATION_ERROR_CODES)[number];

export type ReviewValidationField = keyof CreateReviewInput;

/** Error thrown when review input fails validation before reaching MongoDB. */
export class ReviewValidationError extends Error {
  readonly code: ReviewValidationErrorCode;
  readonly field: ReviewValidationField;

  constructor(code: ReviewValidationErrorCode, field: ReviewValidationField, message: string) {
    super(message);
    this.name = "ReviewValidationError";
    this.code = code;
    this.field = field;
  }
}

type ReviewObjectIdField = "appointmentId" | "patientId" | "doctorId";

const OBJECT_ID_ERROR_CODES: Record<ReviewObjectIdField, ReviewValidationErrorCode> = {
  appointmentId: "INVALID_APPOINTMENT_ID",
  patientId: "INVALID_PATIENT_ID",
  doctorId: "INVALID_DOCTOR_ID",
};

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Review model.",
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

function validateObjectId(value: unknown, field: ReviewObjectIdField): ObjectId {
  if (!(value instanceof ObjectId)) {
    throw new ReviewValidationError(
      OBJECT_ID_ERROR_CODES[field],
      field,
      `${field} must be a valid MongoDB ObjectId.`,
    );
  }
  return value;
}

function validateRating(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < REVIEW_MIN_RATING ||
    value > REVIEW_MAX_RATING
  ) {
    throw new ReviewValidationError(
      "INVALID_RATING",
      "rating",
      `rating must be an integer between ${REVIEW_MIN_RATING} and ${REVIEW_MAX_RATING}.`,
    );
  }
  return value;
}

function normalizeComment(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new ReviewValidationError(
      "INVALID_COMMENT",
      "comment",
      `comment must be a string or null (max ${REVIEW_COMMENT_MAX_LENGTH} characters).`,
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > REVIEW_COMMENT_MAX_LENGTH) {
    throw new ReviewValidationError(
      "INVALID_COMMENT",
      "comment",
      `comment must be a string or null (max ${REVIEW_COMMENT_MAX_LENGTH} characters).`,
    );
  }
  return trimmed;
}

function normalizeIsVisible(value: unknown): boolean {
  if (value === undefined) {
    return REVIEW_DEFAULT_IS_VISIBLE;
  }
  if (typeof value !== "boolean") {
    throw new ReviewValidationError(
      "INVALID_IS_VISIBLE",
      "isVisible",
      "isVisible must be a boolean.",
    );
  }
  return value;
}

/**
 * Reviews are only allowed for completed appointments. The appointment is
 * looked up by _id so the eligibility check reflects the stored appointment
 * status at creation time.
 */
async function assertAppointmentCompleted(appointmentId: ObjectId, database: Db): Promise<void> {
  const appointment = await getAppointmentCollection(database).findOne(
    { _id: appointmentId },
    { projection: { _id: 1, status: 1 } },
  );

  if (!appointment) {
    throw new ReviewValidationError(
      "APPOINTMENT_NOT_FOUND",
      "appointmentId",
      "appointmentId does not reference an existing appointment.",
    );
  }
  if (appointment.status !== "completed") {
    throw new ReviewValidationError(
      "APPOINTMENT_NOT_COMPLETED",
      "appointmentId",
      `Only completed appointments can be reviewed (current status: ${appointment.status}).`,
    );
  }
}

async function ensureReviewCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: REVIEW_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

  try {
    await database.createCollection<ReviewDocument>(REVIEW_COLLECTION_NAME, {
      validator: reviewCollectionValidator,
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

export function getReviewCollection(database?: Db): Collection<ReviewDocument> {
  return resolveDatabase(database).collection<ReviewDocument>(REVIEW_COLLECTION_NAME);
}

/**
 * Creates the reviews collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializeReviewModel(database?: Db): Promise<Collection<ReviewDocument>> {
  const db = resolveDatabase(database);
  await ensureReviewCollection(db);

  const collection = getReviewCollection(db);
  await collection.createIndexes(reviewIndexes);
  return collection;
}

/**
 * Inserts a new review after validating ObjectId references, integer rating,
 * optional comment and visibility. isVisible defaults to true and optional
 * text is trimmed with empty values stored as null. The referenced appointment
 * must exist and have status "completed". A second review for the same
 * appointment is rejected by the unique appointmentId_1 index (MongoDB error
 * code 11000).
 */
export async function createReview(
  input: CreateReviewInput,
  database?: Db,
): Promise<ReviewDocument> {
  const db = resolveDatabase(database);

  const appointmentId = validateObjectId(input.appointmentId, "appointmentId");
  const patientId = validateObjectId(input.patientId, "patientId");
  const doctorId = validateObjectId(input.doctorId, "doctorId");
  const rating = validateRating(input.rating);
  const comment = normalizeComment(input.comment);
  const isVisible = normalizeIsVisible(input.isVisible);

  await assertAppointmentCompleted(appointmentId, db);

  const now = new Date();
  const review: ReviewDocument = {
    _id: new ObjectId(),
    appointmentId,
    patientId,
    doctorId,
    rating,
    comment,
    isVisible,
    createdAt: now,
    updatedAt: now,
  };

  await getReviewCollection(db).insertOne(review);
  return review;
}
