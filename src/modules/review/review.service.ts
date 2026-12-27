import {
  ObjectId,
  type ClientSession,
  type Db,
  type Filter,
  type MongoClient,
} from "mongodb";
import { getDatabase, getMongoClient } from "../../config/database.js";
import { ApiError } from "../../utils/api-error.js";
import { getAppointmentCollection } from "../appointment/appointment.model.js";
import { getDoctorProfileCollection } from "../doctor-profile/doctor-profile.model.js";
import { emitNotificationSafely } from "../notification/notification.service.js";
import { getUserCollection } from "../user/user.model.js";
import type { UserRole } from "../user/user.schema.js";
import { getReviewCollection, type ReviewDocument } from "./review.model.js";
import type {
  CreateReviewPayload,
  ListReviewsQuery,
  UpdateReviewPayload,
} from "./review.validation.js";

export interface ReviewServiceDependencies {
  database?: Db;
  client?: MongoClient;
  now?: () => Date;
}

export interface SafeReview {
  id: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  rating: number;
  comment: string | null;
  isVisible: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicDoctorReviewSummary {
  id: string;
  rating: number;
  comment: string | null;
  patientName: string;
  createdAt: Date;
}

export interface PaginatedReviewsResult<TItem = SafeReview> {
  reviews: TItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const MONGO_DUPLICATE_KEY_ERROR_CODE = 11000;

function resolveDb(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Review service.",
    );
  }
  return db;
}

function resolveClient(client?: MongoClient): MongoClient {
  const resolved = client ?? getMongoClient();
  if (!resolved) {
    throw ApiError.internal(
      "MongoDB client transaction support is unavailable for review operations",
    );
  }
  return resolved;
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

async function runInTransaction<TResult>(
  deps: ReviewServiceDependencies,
  work: (session: ClientSession) => Promise<TResult>,
): Promise<TResult> {
  const client = resolveClient(deps.client);
  const session = client.startSession();
  try {
    let result!: TResult;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export function toSafeReview(doc: ReviewDocument): SafeReview {
  return {
    id: doc._id.toHexString(),
    appointmentId: doc.appointmentId.toHexString(),
    patientId: doc.patientId.toHexString(),
    doctorId: doc.doctorId.toHexString(),
    rating: doc.rating,
    comment: doc.comment ?? null,
    isVisible: doc.isVisible,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Recalculates `averageRating` and `totalReviews` on `doctorProfiles` from
 * actual visible reviews (`isVisible: true`) using MongoDB `$group` inside
 * the active transaction, preventing drift from concurrent edits/deletes.
 */
async function recalculateDoctorRatingAggregates(
  db: Db,
  doctorUserId: ObjectId,
  now: Date,
  session: ClientSession,
): Promise<void> {
  const stats = (await getReviewCollection(db)
    .aggregate(
      [
        { $match: { doctorId: doctorUserId, isVisible: true } },
        {
          $group: {
            _id: null,
            averageRating: { $avg: "$rating" },
            totalReviews: { $sum: 1 },
          },
        },
      ],
      { session },
    )
    .toArray()) as Array<{ averageRating: number; totalReviews: number }>;

  const totalReviews = stats[0]?.totalReviews ?? 0;
  const averageRating =
    totalReviews === 0 ? 0 : Math.round((stats[0]!.averageRating ?? 0) * 100) / 100;

  await getDoctorProfileCollection(db).findOneAndUpdate(
    { userId: doctorUserId },
    { $set: { averageRating, totalReviews, updatedAt: now } },
    { session },
  );
}

/**
 * Submits a patient review for a completed appointment inside a transaction,
 * mapping `appointment.doctorId` (DoctorProfile._id) -> `DoctorProfile.userId`
 * (`Review.doctorId`) and recalculating doctor rating aggregates.
 */
export async function submitReview(
  patientId: ObjectId,
  input: CreateReviewPayload,
  deps: ReviewServiceDependencies = {},
): Promise<SafeReview> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();

  const created = await runInTransaction(deps, async (session) => {
    const appointment = await getAppointmentCollection(db).findOne(
      { _id: input.appointmentId },
      { projection: { _id: 1, patientId: 1, doctorId: 1, status: 1 }, session },
    );
    if (!appointment) {
      throw ApiError.notFound("Appointment not found", [
        { field: "appointmentId", code: "APPOINTMENT_NOT_FOUND", message: "Appointment not found" },
      ]);
    }
    if (!appointment.patientId.equals(patientId)) {
      throw ApiError.forbidden("You can only review your own appointments");
    }
    if (appointment.status !== "completed") {
      throw ApiError.conflict(
        `Only completed appointments can be reviewed (current: ${appointment.status})`,
        [
          {
            field: "appointmentId",
            code: "APPOINTMENT_NOT_COMPLETED",
            message: "Appointment must be completed before reviewing",
          },
        ],
      );
    }

    const doctorProfile = await getDoctorProfileCollection(db).findOne(
      { _id: appointment.doctorId },
      { projection: { _id: 1, userId: 1 }, session },
    );
    if (!doctorProfile) {
      throw ApiError.notFound("Doctor profile not found");
    }

    const reviews = getReviewCollection(db);
    const existing = await reviews.findOne(
      { appointmentId: appointment._id },
      { projection: { _id: 1 }, session },
    );
    if (existing) {
      throw ApiError.conflict("A review already exists for this appointment", [
        {
          field: "appointmentId",
          code: "REVIEW_ALREADY_EXISTS",
          message: "You have already reviewed this appointment",
        },
      ]);
    }

    const review: ReviewDocument = {
      _id: new ObjectId(),
      appointmentId: appointment._id,
      patientId,
      doctorId: doctorProfile.userId,
      rating: input.rating,
      comment: input.comment,
      isVisible: true,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await reviews.insertOne(review, { session });
    } catch (error) {
      if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
        throw ApiError.conflict("A review already exists for this appointment", [
          {
            field: "appointmentId",
            code: "REVIEW_ALREADY_EXISTS",
            message: "You have already reviewed this appointment",
          },
        ]);
      }
      throw error;
    }

    await recalculateDoctorRatingAggregates(db, doctorProfile.userId, now, session);
    return toSafeReview(review);
  });

  await emitNotificationSafely(
    {
      recipientId: new ObjectId(created.doctorId),
      senderId: patientId,
      type: "review_received",
      title: "New Patient Review",
      message: `You received a new ${created.rating}-star review for a completed appointment.`,
      relatedId: new ObjectId(created.id),
      relatedModel: "Review",
      actionUrl: `/appointments/${created.appointmentId}`,
    },
    db,
  );

  return created;
}

export async function listMyReviews(
  patientId: ObjectId,
  query: ListReviewsQuery,
  deps: ReviewServiceDependencies = {},
): Promise<PaginatedReviewsResult> {
  const db = resolveDb(deps.database);
  const filter: Filter<ReviewDocument> = { patientId };
  const collection = getReviewCollection(db);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    reviews: docs.map(toSafeReview),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

/**
 * Lists visible reviews for a publicly visible (approved + active user) doctor.
 * Accepts `doctorProfileId` (`DoctorProfile._id`), resolving `DoctorProfile.userId`
 * to query `reviews.doctorId`.
 */
export async function listPublicDoctorReviews(
  doctorProfileId: ObjectId,
  query: ListReviewsQuery,
  deps: ReviewServiceDependencies = {},
): Promise<PaginatedReviewsResult<PublicDoctorReviewSummary>> {
  const db = resolveDb(deps.database);
  const profile = await getDoctorProfileCollection(db).findOne(
    { _id: doctorProfileId, verificationStatus: "approved" },
    { projection: { _id: 1, userId: 1 } },
  );
  if (!profile) {
    throw ApiError.notFound("Doctor not found", [
      { field: "doctorId", code: "DOCTOR_NOT_FOUND", message: "Doctor not found" },
    ]);
  }

  const doctorUser = await getUserCollection(db).findOne(
    { _id: profile.userId, status: "active" },
    { projection: { _id: 1 } },
  );
  if (!doctorUser) {
    throw ApiError.notFound("Doctor not found", [
      { field: "doctorId", code: "DOCTOR_NOT_FOUND", message: "Doctor not found" },
    ]);
  }

  const filter: Filter<ReviewDocument> = { doctorId: profile.userId, isVisible: true };
  const collection = getReviewCollection(db);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  const patientIds = [...new Set(docs.map((d) => d.patientId.toHexString()))].map(
    (hex) => new ObjectId(hex),
  );
  const patients =
    patientIds.length > 0
      ? await getUserCollection(db)
          .find({ _id: { $in: patientIds } }, { projection: { _id: 1, name: 1 } })
          .toArray()
      : [];
  const patientNames = new Map(patients.map((p) => [p._id.toHexString(), p.name]));

  return {
    reviews: docs.map((doc) => ({
      id: doc._id.toHexString(),
      rating: doc.rating,
      comment: doc.comment ?? null,
      patientName: patientNames.get(doc.patientId.toHexString()) ?? "Patient",
      createdAt: doc.createdAt,
    })),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function updateMyReview(
  reviewId: ObjectId,
  patientId: ObjectId,
  input: UpdateReviewPayload,
  deps: ReviewServiceDependencies = {},
): Promise<SafeReview> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();

  return runInTransaction(deps, async (session) => {
    const reviews = getReviewCollection(db);
    const existing = await reviews.findOne({ _id: reviewId }, { session });
    if (!existing) {
      throw ApiError.notFound("Review not found", [
        { field: "id", code: "REVIEW_NOT_FOUND", message: "Review not found" },
      ]);
    }
    if (!existing.patientId.equals(patientId)) {
      throw ApiError.forbidden("You can only update your own reviews");
    }

    const updated = await reviews.findOneAndUpdate(
      { _id: reviewId, patientId },
      { $set: { ...input, updatedAt: now } },
      { returnDocument: "after", session },
    );
    if (!updated) {
      throw ApiError.notFound("Review not found", [
        { field: "id", code: "REVIEW_NOT_FOUND", message: "Review not found" },
      ]);
    }

    await recalculateDoctorRatingAggregates(db, existing.doctorId, now, session);
    return toSafeReview(updated);
  });
}

export async function deleteReviewForActor(
  reviewId: ObjectId,
  actor: { userId: ObjectId; role: UserRole },
  deps: ReviewServiceDependencies = {},
): Promise<{ deletedId: string }> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();

  return runInTransaction(deps, async (session) => {
    const reviews = getReviewCollection(db);
    const existing = await reviews.findOne({ _id: reviewId }, { session });
    if (!existing) {
      throw ApiError.notFound("Review not found", [
        { field: "id", code: "REVIEW_NOT_FOUND", message: "Review not found" },
      ]);
    }
    if (actor.role !== "admin" && !existing.patientId.equals(actor.userId)) {
      throw ApiError.forbidden("You can only delete your own reviews");
    }

    await reviews.deleteOne({ _id: reviewId }, { session });
    await recalculateDoctorRatingAggregates(db, existing.doctorId, now, session);

    return { deletedId: reviewId.toHexString() };
  });
}
