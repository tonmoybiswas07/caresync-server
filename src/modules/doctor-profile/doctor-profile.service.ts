import type { Db, Filter, ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { ApiError } from "../../utils/api-error.js";
import {
  createDoctorProfile,
  getDoctorProfileCollection,
  validateClinicIds,
  type DoctorProfileDocument,
  type DoctorVerificationStatus,
} from "./doctor-profile.model.js";
import type {
  CreateMyDoctorProfileInput,
  ListDoctorProfilesQuery,
  UpdateMyDoctorProfileInput,
} from "./doctor-profile.validation.js";

export interface DoctorProfileServiceDependencies {
  database?: Db;
}

export interface SafeDoctorProfile {
  id: string;
  userId: string;
  professionalTitle: string;
  specialization: string;
  qualifications: string[];
  experienceYears: number;
  consultationFee: number;
  bio: string;
  languages: string[];
  clinicIds: string[];
  licenseNumber: string;
  licenseDocuments: string[];
  verificationStatus: DoctorVerificationStatus;
  averageRating: number;
  totalReviews: number;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedDoctorProfilesResult {
  doctorProfiles: SafeDoctorProfile[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const VERIFICATION_SENSITIVE_FIELDS: ReadonlyArray<keyof UpdateMyDoctorProfileInput> = [
  "specialization",
  "qualifications",
  "licenseNumber",
  "licenseDocuments",
];

function resolveDb(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the DoctorProfile service.",
    );
  }
  return db;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function toSafeDoctorProfile(profile: DoctorProfileDocument): SafeDoctorProfile {
  return {
    id: profile._id.toHexString(),
    userId: profile.userId.toHexString(),
    professionalTitle: profile.professionalTitle,
    specialization: profile.specialization,
    qualifications: [...profile.qualifications],
    experienceYears: profile.experienceYears,
    consultationFee: profile.consultationFee,
    bio: profile.bio,
    languages: [...profile.languages],
    clinicIds: profile.clinicIds.map((clinicId) => clinicId.toHexString()),
    licenseNumber: profile.licenseNumber,
    licenseDocuments: [...profile.licenseDocuments],
    verificationStatus: profile.verificationStatus,
    averageRating: profile.averageRating,
    totalReviews: profile.totalReviews,
    isAvailable: profile.isAvailable,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

export async function createMyDoctorProfile(
  userId: ObjectId,
  input: CreateMyDoctorProfileInput,
  deps: DoctorProfileServiceDependencies = {},
): Promise<SafeDoctorProfile> {
  const db = resolveDb(deps.database);
  const profile = await createDoctorProfile(
    {
      userId,
      professionalTitle: input.professionalTitle,
      specialization: input.specialization,
      qualifications: input.qualifications,
      experienceYears: input.experienceYears,
      consultationFee: input.consultationFee,
      bio: input.bio,
      languages: input.languages,
      clinicIds: input.clinicIds,
      licenseNumber: input.licenseNumber,
      licenseDocuments: input.licenseDocuments,
      verificationStatus: "pending",
      isAvailable: false,
    },
    db,
  );
  return toSafeDoctorProfile(profile);
}

export async function getMyDoctorProfile(
  userId: ObjectId,
  deps: DoctorProfileServiceDependencies = {},
): Promise<SafeDoctorProfile> {
  const profile = await getDoctorProfileCollection(deps.database).findOne({ userId });
  if (!profile) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found for this user" },
    ]);
  }
  return toSafeDoctorProfile(profile);
}

/**
 * Updates editable professional fields for the authenticated operator's profile.
 * If an approved profile modifies verification-sensitive fields (specialization,
 * qualifications, licenseNumber, or licenseDocuments), verificationStatus resets
 * to "pending" and isAvailable resets to false for admin re-review.
 */
export async function updateMyDoctorProfile(
  userId: ObjectId,
  input: UpdateMyDoctorProfileInput,
  deps: DoctorProfileServiceDependencies = {},
): Promise<SafeDoctorProfile> {
  const db = resolveDb(deps.database);
  const collection = getDoctorProfileCollection(db);

  const existing = await collection.findOne({ userId });
  if (!existing) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found for this user" },
    ]);
  }

  const setFields: Partial<DoctorProfileDocument> = {
    updatedAt: new Date(),
  };

  if (input.professionalTitle !== undefined) {
    setFields.professionalTitle = input.professionalTitle;
  }
  if (input.specialization !== undefined) {
    setFields.specialization = input.specialization;
  }
  if (input.qualifications !== undefined) {
    setFields.qualifications = input.qualifications;
  }
  if (input.experienceYears !== undefined) {
    setFields.experienceYears = input.experienceYears;
  }
  if (input.consultationFee !== undefined) {
    setFields.consultationFee = input.consultationFee;
  }
  if (input.bio !== undefined) {
    setFields.bio = input.bio;
  }
  if (input.languages !== undefined) {
    setFields.languages = input.languages;
  }
  if (input.clinicIds !== undefined) {
    setFields.clinicIds = await validateClinicIds(input.clinicIds, db);
  }
  if (input.licenseNumber !== undefined) {
    setFields.licenseNumber = input.licenseNumber;
  }
  if (input.licenseDocuments !== undefined) {
    setFields.licenseDocuments = input.licenseDocuments;
  }

  const modifiedVerificationField = VERIFICATION_SENSITIVE_FIELDS.some(
    (field) => input[field] !== undefined,
  );
  if (existing.verificationStatus === "approved" && modifiedVerificationField) {
    setFields.verificationStatus = "pending";
    setFields.isAvailable = false;
  }

  const updated = await collection.findOneAndUpdate(
    { _id: existing._id },
    { $set: setFields },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found" },
    ]);
  }
  return toSafeDoctorProfile(updated);
}

export async function updateMyAvailability(
  userId: ObjectId,
  isAvailable: boolean,
  deps: DoctorProfileServiceDependencies = {},
): Promise<SafeDoctorProfile> {
  const collection = getDoctorProfileCollection(deps.database);
  const existing = await collection.findOne({ userId });
  if (!existing) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found for this user" },
    ]);
  }

  if (isAvailable && existing.verificationStatus !== "approved") {
    throw ApiError.forbidden("Only approved doctor profiles can be marked as available", [
      {
        field: "isAvailable",
        code: "PROFILE_NOT_APPROVED",
        message: "Profile must be approved before enabling availability",
      },
    ]);
  }

  const updated = await collection.findOneAndUpdate(
    { _id: existing._id },
    { $set: { isAvailable, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found" },
    ]);
  }
  return toSafeDoctorProfile(updated);
}

export async function submitMyVerification(
  userId: ObjectId,
  deps: DoctorProfileServiceDependencies = {},
): Promise<SafeDoctorProfile> {
  const collection = getDoctorProfileCollection(deps.database);
  const existing = await collection.findOne({ userId });
  if (!existing) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found for this user" },
    ]);
  }

  if (existing.verificationStatus === "approved") {
    throw ApiError.conflict("Doctor profile is already approved", [
      { code: "ALREADY_VERIFIED", message: "Doctor profile is already approved" },
    ]);
  }
  if (existing.verificationStatus === "pending") {
    throw ApiError.conflict("Doctor profile verification is already pending review", [
      {
        code: "VERIFICATION_ALREADY_PENDING",
        message: "Doctor profile verification is already pending review",
      },
    ]);
  }

  // Validate required professional & license fields before re-submitting a rejected profile.
  if (
    !existing.professionalTitle.trim() ||
    !existing.specialization.trim() ||
    existing.qualifications.length === 0 ||
    existing.languages.length === 0 ||
    !existing.licenseNumber.trim() ||
    existing.licenseDocuments.length === 0
  ) {
    throw ApiError.badRequest("Doctor profile is missing required verification details", [
      {
        code: "INCOMPLETE_PROFILE",
        message: "Complete all required professional and license fields before submitting",
      },
    ]);
  }

  const updated = await collection.findOneAndUpdate(
    { _id: existing._id },
    { $set: { verificationStatus: "pending", isAvailable: false, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found" },
    ]);
  }
  return toSafeDoctorProfile(updated);
}

export async function listDoctorProfiles(
  query: ListDoctorProfilesQuery,
  deps: DoctorProfileServiceDependencies = {},
): Promise<PaginatedDoctorProfilesResult> {
  const filter: Filter<DoctorProfileDocument> = {};
  if (query.verificationStatus) {
    filter.verificationStatus = query.verificationStatus;
  }
  if (query.specialization) {
    filter.specialization = new RegExp(escapeRegex(query.specialization), "i");
  }

  const collection = getDoctorProfileCollection(deps.database);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    doctorProfiles: docs.map((doc) => toSafeDoctorProfile(doc)),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function getDoctorProfileById(
  profileId: ObjectId,
  deps: DoctorProfileServiceDependencies = {},
): Promise<SafeDoctorProfile> {
  const profile = await getDoctorProfileCollection(deps.database).findOne({ _id: profileId });
  if (!profile) {
    throw ApiError.notFound("Doctor profile not found", [
      { field: "id", code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found" },
    ]);
  }
  return toSafeDoctorProfile(profile);
}

export async function updateDoctorVerification(
  profileId: ObjectId,
  nextStatus: "approved" | "rejected",
  deps: DoctorProfileServiceDependencies = {},
): Promise<SafeDoctorProfile> {
  const collection = getDoctorProfileCollection(deps.database);
  const existing = await collection.findOne({ _id: profileId });
  if (!existing) {
    throw ApiError.notFound("Doctor profile not found", [
      { field: "id", code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found" },
    ]);
  }

  if (existing.verificationStatus === nextStatus) {
    throw ApiError.conflict(`Doctor profile is already ${nextStatus}`, [
      {
        field: "verificationStatus",
        code: "INVALID_VERIFICATION_TRANSITION",
        message: `Doctor profile is already ${nextStatus}`,
      },
    ]);
  }

  if (nextStatus === "approved") {
    const missing: string[] = [];
    if (!existing.professionalTitle.trim()) missing.push("professionalTitle");
    if (!existing.specialization.trim()) missing.push("specialization");
    if (existing.qualifications.length === 0) missing.push("qualifications");
    if (existing.experienceYears < 0) missing.push("experienceYears");
    if (existing.consultationFee < 0) missing.push("consultationFee");
    if (existing.languages.length === 0) missing.push("languages");
    if (!existing.licenseNumber.trim()) missing.push("licenseNumber");
    if (existing.licenseDocuments.length === 0) missing.push("licenseDocuments");
    if (missing.length > 0) {
      throw ApiError.badRequest(
        "Doctor profile is missing required fields for approval",
        missing.map((field) => ({
          field,
          code: "INCOMPLETE_PROFILE",
          message: `${field} must be completed before approving this profile`,
        })),
      );
    }
  }

  const setFields: Partial<DoctorProfileDocument> = {
    verificationStatus: nextStatus,
    updatedAt: new Date(),
  };
  if (nextStatus === "rejected") {
    setFields.isAvailable = false;
  }

  const updated = await collection.findOneAndUpdate(
    { _id: profileId },
    { $set: setFields },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.notFound("Doctor profile not found", [
      { field: "id", code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found" },
    ]);
  }
  return toSafeDoctorProfile(updated);
}

export async function updateDoctorAvailabilityById(
  profileId: ObjectId,
  isAvailable: boolean,
  deps: DoctorProfileServiceDependencies = {},
): Promise<SafeDoctorProfile> {
  const collection = getDoctorProfileCollection(deps.database);
  const existing = await collection.findOne({ _id: profileId });
  if (!existing) {
    throw ApiError.notFound("Doctor profile not found", [
      { field: "id", code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found" },
    ]);
  }

  if (isAvailable && existing.verificationStatus !== "approved") {
    throw ApiError.conflict("Only approved doctor profiles can be marked as available", [
      {
        field: "isAvailable",
        code: "PROFILE_NOT_APPROVED",
        message: "Profile must be approved before enabling availability",
      },
    ]);
  }

  const updated = await collection.findOneAndUpdate(
    { _id: profileId },
    { $set: { isAvailable, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.notFound("Doctor profile not found", [
      { field: "id", code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found" },
    ]);
  }
  return toSafeDoctorProfile(updated);
}
