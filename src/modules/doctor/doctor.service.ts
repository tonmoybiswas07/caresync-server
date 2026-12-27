import type { Db, Document, ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import { getClinicCollection } from "../clinic/clinic.model.js";
import { getDoctorProfileCollection } from "../doctor-profile/doctor-profile.model.js";
import type {
  DoctorSortField,
  ListPublicDoctorsQuery,
  SortOrder,
} from "./doctor.validation.js";

export interface DoctorSearchServiceDependencies {
  database?: Db;
}

export interface PublicDoctorClinicSummary {
  id: string;
  name: string;
  slug: string;
  city: string | null;
  address: string;
}

export interface PublicDoctorSummary {
  id: string;
  name: string;
  profileImage: string | null;
  professionalTitle: string;
  specialization: string;
  qualifications: string[];
  experienceYears: number;
  consultationFee: number;
  bio: string;
  languages: string[];
  clinics: PublicDoctorClinicSummary[];
  averageRating: number;
  totalReviews: number;
  isAvailable: boolean;
}

export interface PublicDoctorSearchResult {
  results: PublicDoctorSummary[];
  currentPage: number;
  limit: number;
  totalResults: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

interface AggregatedDoctorDoc {
  _id: ObjectId;
  professionalTitle: string;
  specialization: string;
  qualifications: string[];
  experienceYears: number;
  consultationFee: number;
  bio: string;
  languages: string[];
  averageRating: number;
  totalReviews: number;
  isAvailable: boolean;
  user: {
    _id: ObjectId;
    name: string;
    profileImage?: string | null;
  };
  clinics?: Array<{
    _id: ObjectId;
    name: string;
    slug: string;
    city?: string | null;
    address: string;
  }>;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSortStage(sortBy: DoctorSortField, order: SortOrder): Record<string, 1 | -1> {
  const dir: 1 | -1 = order === "asc" ? 1 : -1;
  switch (sortBy) {
    case "rating":
      return { averageRating: dir, _id: 1 };
    case "experience":
      return { experienceYears: dir, _id: 1 };
    case "fee":
      return { consultationFee: dir, _id: 1 };
    case "name":
      return { "user.name": dir, _id: 1 };
  }
}

function toPublicDoctorSummary(doc: AggregatedDoctorDoc): PublicDoctorSummary {
  return {
    id: doc._id.toHexString(),
    name: doc.user.name,
    profileImage: doc.user.profileImage ?? null,
    professionalTitle: doc.professionalTitle,
    specialization: doc.specialization,
    qualifications: [...doc.qualifications],
    experienceYears: doc.experienceYears,
    consultationFee: doc.consultationFee,
    bio: doc.bio,
    languages: [...doc.languages],
    clinics: (doc.clinics ?? []).map((clinic) => ({
      id: clinic._id.toHexString(),
      name: clinic.name,
      slug: clinic.slug,
      city: clinic.city ?? null,
      address: clinic.address,
    })),
    averageRating: doc.averageRating,
    totalReviews: doc.totalReviews,
    isAvailable: doc.isAvailable,
  };
}

/**
 * Searches publicly visible (approved + active user) doctor profiles using a
 * single MongoDB aggregation pipeline with early selective $match stages,
 * $lookup joins for active users and active clinics, and server-side $facet
 * pagination. Sensitive fields (passwordHash, licenseNumber, licenseDocuments,
 * email) are never projected.
 */
export async function searchPublicDoctors(
  query: ListPublicDoctorsQuery,
  deps: DoctorSearchServiceDependencies = {},
): Promise<PublicDoctorSearchResult> {
  // If filtering by clinicId, ensure the clinic exists and is active first.
  if (query.clinicId) {
    const activeClinic = await getClinicCollection(deps.database).findOne(
      { _id: query.clinicId, isActive: true },
      { projection: { _id: 1 } },
    );
    if (!activeClinic) {
      return {
        results: [],
        currentPage: query.page,
        limit: query.limit,
        totalResults: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: query.page > 1,
      };
    }
  }

  const initialMatch: Record<string, unknown> = {
    verificationStatus: "approved",
  };
  if (query.available !== undefined) {
    initialMatch.isAvailable = query.available;
  }
  if (query.specialization) {
    initialMatch.specialization = new RegExp(escapeRegex(query.specialization), "i");
  }
  if (query.clinicId) {
    initialMatch.clinicIds = query.clinicId;
  }
  if (query.minFee !== undefined || query.maxFee !== undefined) {
    const feeFilter: Record<string, number> = {};
    if (query.minFee !== undefined) feeFilter.$gte = query.minFee;
    if (query.maxFee !== undefined) feeFilter.$lte = query.maxFee;
    initialMatch.consultationFee = feeFilter;
  }
  if (query.minExperience !== undefined || query.maxExperience !== undefined) {
    const expFilter: Record<string, number> = {};
    if (query.minExperience !== undefined) expFilter.$gte = query.minExperience;
    if (query.maxExperience !== undefined) expFilter.$lte = query.maxExperience;
    initialMatch.experienceYears = expFilter;
  }
  if (query.minRating !== undefined) {
    initialMatch.averageRating = { $gte: query.minRating };
  }

  const pipeline: Document[] = [
    { $match: initialMatch },
    // Join owning User only if active, projecting safe display fields only.
    {
      $lookup: {
        from: "users",
        localField: "userId",
        foreignField: "_id",
        pipeline: [
          { $match: { status: "active" } },
          { $project: { _id: 1, name: 1, profileImage: 1 } },
        ],
        as: "user",
      },
    },
    { $unwind: "$user" },
  ];

  if (query.search) {
    const searchRegex = new RegExp(escapeRegex(query.search), "i");
    pipeline.push({
      $match: {
        $or: [
          { "user.name": searchRegex },
          { professionalTitle: searchRegex },
          { specialization: searchRegex },
        ],
      },
    });
  }

  const skip = (query.page - 1) * query.limit;
  const sortStage = buildSortStage(query.sortBy, query.order);

  pipeline.push({
    $facet: {
      metadata: [{ $count: "totalResults" }],
      results: [
        { $sort: sortStage },
        { $skip: skip },
        { $limit: query.limit },
        // Join active clinics only for the current paginated slice (avoids N+1).
        {
          $lookup: {
            from: "clinics",
            localField: "clinicIds",
            foreignField: "_id",
            pipeline: [
              { $match: { isActive: true } },
              { $project: { _id: 1, name: 1, slug: 1, city: 1, address: 1 } },
            ],
            as: "clinics",
          },
        },
        {
          $project: {
            _id: 1,
            professionalTitle: 1,
            specialization: 1,
            qualifications: 1,
            experienceYears: 1,
            consultationFee: 1,
            bio: 1,
            languages: 1,
            averageRating: 1,
            totalReviews: 1,
            isAvailable: 1,
            user: 1,
            clinics: 1,
          },
        },
      ],
    },
  });

  const aggregated = (await getDoctorProfileCollection(deps.database)
    .aggregate(pipeline)
    .toArray()) as Array<{
    metadata: Array<{ totalResults: number }>;
    results: AggregatedDoctorDoc[];
  }>;

  const facetResult = aggregated[0];
  const totalResults = facetResult?.metadata[0]?.totalResults ?? 0;
  const totalPages = totalResults === 0 ? 0 : Math.ceil(totalResults / query.limit);

  return {
    results: (facetResult?.results ?? []).map(toPublicDoctorSummary),
    currentPage: query.page,
    limit: query.limit,
    totalResults,
    totalPages,
    hasNextPage: query.page < totalPages,
    hasPreviousPage: query.page > 1 && totalPages > 0,
  };
}

export async function getPublicDoctorById(
  doctorId: ObjectId,
  deps: DoctorSearchServiceDependencies = {},
): Promise<PublicDoctorSummary> {
  const pipeline: Document[] = [
    {
      $match: {
        _id: doctorId,
        verificationStatus: "approved",
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "userId",
        foreignField: "_id",
        pipeline: [
          { $match: { status: "active" } },
          { $project: { _id: 1, name: 1, profileImage: 1 } },
        ],
        as: "user",
      },
    },
    { $unwind: "$user" },
    {
      $lookup: {
        from: "clinics",
        localField: "clinicIds",
        foreignField: "_id",
        pipeline: [
          { $match: { isActive: true } },
          { $project: { _id: 1, name: 1, slug: 1, city: 1, address: 1 } },
        ],
        as: "clinics",
      },
    },
    {
      $project: {
        _id: 1,
        professionalTitle: 1,
        specialization: 1,
        qualifications: 1,
        experienceYears: 1,
        consultationFee: 1,
        bio: 1,
        languages: 1,
        averageRating: 1,
        totalReviews: 1,
        isAvailable: 1,
        user: 1,
        clinics: 1,
      },
    },
  ];

  const docs = (await getDoctorProfileCollection(deps.database)
    .aggregate(pipeline)
    .toArray()) as AggregatedDoctorDoc[];

  const doctor = docs[0];
  if (!doctor) {
    throw ApiError.notFound("Doctor not found", [
      { field: "id", code: "DOCTOR_NOT_FOUND", message: "Doctor not found" },
    ]);
  }

  return toPublicDoctorSummary(doctor);
}
