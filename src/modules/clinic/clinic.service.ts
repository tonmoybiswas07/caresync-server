import type { Db, Filter, ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import { getDoctorProfileCollection } from "../doctor-profile/doctor-profile.model.js";
import {
  createClinic,
  getClinicCollection,
  type ClinicDocument,
  type GeoPoint,
  type OpeningHours,
} from "./clinic.model.js";
import type {
  CreateClinicPayload,
  ListClinicsQuery,
  UpdateClinicPayload,
} from "./clinic.validation.js";

export interface ClinicServiceDependencies {
  database?: Db;
}

export interface SafeClinic {
  id: string;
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
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedClinicsResult {
  clinics: SafeClinic[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const MONGO_DUPLICATE_KEY_ERROR_CODE = 11000;

function hasMongoErrorCode(error: unknown, code: number): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "number" &&
    error.code === code
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function toSafeClinic(doc: ClinicDocument): SafeClinic {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? null,
    logo: doc.logo ?? null,
    images: [...doc.images],
    email: doc.email ?? null,
    phone: doc.phone ?? null,
    address: doc.address,
    city: doc.city ?? null,
    state: doc.state ?? null,
    country: doc.country ?? null,
    postalCode: doc.postalCode ?? null,
    location: doc.location ?? null,
    facilities: [...doc.facilities],
    openingHours: { ...doc.openingHours },
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function createClinicRecord(
  input: CreateClinicPayload,
  deps: ClinicServiceDependencies = {},
): Promise<SafeClinic> {
  const collection = getClinicCollection(deps.database);
  const existing = await collection.findOne(
    { slug: input.slug },
    { projection: { _id: 1 } },
  );
  if (existing) {
    throw ApiError.conflict("A clinic with this slug already exists", [
      {
        field: "slug",
        code: "CLINIC_ALREADY_EXISTS",
        message: "A clinic with this slug already exists",
      },
    ]);
  }

  try {
    const clinic = await createClinic(input, deps.database);
    return toSafeClinic(clinic);
  } catch (error) {
    if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
      throw ApiError.conflict("A clinic with this slug already exists", [
        {
          field: "slug",
          code: "CLINIC_ALREADY_EXISTS",
          message: "A clinic with this slug already exists",
        },
      ]);
    }
    throw error;
  }
}

export async function listActiveClinics(
  query: ListClinicsQuery,
  deps: ClinicServiceDependencies = {},
): Promise<PaginatedClinicsResult> {
  const filter: Filter<ClinicDocument> = { isActive: true };
  if (query.city) {
    filter.city = new RegExp(`^${escapeRegex(query.city)}$`, "i");
  }
  if (query.search) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [
      { name: pattern },
      { address: pattern },
      { city: pattern },
      { state: pattern },
      { country: pattern },
    ];
  }

  const collection = getClinicCollection(deps.database);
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
    clinics: docs.map((doc) => toSafeClinic(doc)),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function getActiveClinicById(
  clinicId: ObjectId,
  deps: ClinicServiceDependencies = {},
): Promise<SafeClinic> {
  const clinic = await getClinicCollection(deps.database).findOne({
    _id: clinicId,
    isActive: true,
  });
  if (!clinic) {
    throw ApiError.notFound("Clinic not found", [
      { field: "id", code: "CLINIC_NOT_FOUND", message: "Clinic not found" },
    ]);
  }
  return toSafeClinic(clinic);
}

export async function updateClinicRecord(
  clinicId: ObjectId,
  input: UpdateClinicPayload,
  deps: ClinicServiceDependencies = {},
): Promise<SafeClinic> {
  const collection = getClinicCollection(deps.database);
  const existing = await collection.findOne({ _id: clinicId });
  if (!existing) {
    throw ApiError.notFound("Clinic not found", [
      { field: "id", code: "CLINIC_NOT_FOUND", message: "Clinic not found" },
    ]);
  }

  if (input.slug !== undefined && input.slug !== existing.slug) {
    const conflict = await collection.findOne(
      { _id: { $ne: clinicId }, slug: input.slug },
      { projection: { _id: 1 } },
    );
    if (conflict) {
      throw ApiError.conflict("A clinic with this slug already exists", [
        {
          field: "slug",
          code: "CLINIC_ALREADY_EXISTS",
          message: "A clinic with this slug already exists",
        },
      ]);
    }
  }

  const setFields: Partial<ClinicDocument> = {
    ...input,
    updatedAt: new Date(),
  };

  try {
    const updated = await collection.findOneAndUpdate(
      { _id: clinicId },
      { $set: setFields },
      { returnDocument: "after" },
    );
    if (!updated) {
      throw ApiError.notFound("Clinic not found", [
        { field: "id", code: "CLINIC_NOT_FOUND", message: "Clinic not found" },
      ]);
    }
    return toSafeClinic(updated);
  } catch (error) {
    if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
      throw ApiError.conflict("A clinic with this slug already exists", [
        {
          field: "slug",
          code: "CLINIC_ALREADY_EXISTS",
          message: "A clinic with this slug already exists",
        },
      ]);
    }
    throw error;
  }
}

/**
 * Checks DoctorProfile references before soft-deactivating a clinic.
 * If any DoctorProfile references the clinic in `clinicIds`, rejects with 409
 * so existing doctor-clinic associations are never silently broken.
 */
export async function deactivateClinicRecord(
  clinicId: ObjectId,
  deps: ClinicServiceDependencies = {},
): Promise<SafeClinic> {
  const collection = getClinicCollection(deps.database);
  const existing = await collection.findOne({ _id: clinicId });
  if (!existing) {
    throw ApiError.notFound("Clinic not found", [
      { field: "id", code: "CLINIC_NOT_FOUND", message: "Clinic not found" },
    ]);
  }

  const referencedByDoctor = await getDoctorProfileCollection(deps.database).findOne(
    { clinicIds: clinicId },
    { projection: { _id: 1 } },
  );
  if (referencedByDoctor) {
    throw ApiError.conflict(
      "Clinic is referenced by one or more doctor profiles and cannot be deleted",
      [
        {
          field: "id",
          code: "CLINIC_IN_USE",
          message:
            "Remove clinic references from doctor profiles before deleting, or update status via PATCH",
        },
      ],
    );
  }

  const updated = await collection.findOneAndUpdate(
    { _id: clinicId },
    { $set: { isActive: false, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.notFound("Clinic not found", [
      { field: "id", code: "CLINIC_NOT_FOUND", message: "Clinic not found" },
    ]);
  }
  return toSafeClinic(updated);
}
