import type { Document, IndexDescription, ObjectId } from "mongodb";

export const DOCTOR_PROFILE_COLLECTION_NAME = "doctorProfiles";

export const DOCTOR_VERIFICATION_STATUSES = ["pending", "approved", "rejected"] as const;
export type DoctorVerificationStatus = (typeof DOCTOR_VERIFICATION_STATUSES)[number];

export const DOCTOR_DEFAULT_VERIFICATION_STATUS: DoctorVerificationStatus = "pending";
export const DOCTOR_DEFAULT_AVERAGE_RATING = 0;
export const DOCTOR_DEFAULT_TOTAL_REVIEWS = 0;
export const DOCTOR_DEFAULT_IS_AVAILABLE = false;

export interface DoctorProfileDocument extends Document {
  _id: ObjectId;
  userId: ObjectId;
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
  verificationStatus: DoctorVerificationStatus;
  averageRating: number;
  totalReviews: number;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateDoctorProfileInput {
  userId: ObjectId;
  professionalTitle: string;
  specialization: string;
  qualifications: string[];
  experienceYears: number;
  consultationFee: number;
  bio: string;
  languages: string[];
  clinicIds?: ObjectId[];
  licenseNumber: string;
  licenseDocuments: string[];
  verificationStatus?: DoctorVerificationStatus;
  averageRating?: number;
  totalReviews?: number;
  isAvailable?: boolean;
}

export const doctorProfileCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "DoctorProfile",
    required: [
      "userId",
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
      "verificationStatus",
      "averageRating",
      "totalReviews",
      "isAvailable",
      "createdAt",
      "updatedAt",
    ],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      userId: {
        bsonType: "objectId",
        description: "Reference to the owning User document (_id in the users collection).",
      },
      professionalTitle: {
        bsonType: "string",
        minLength: 1,
        maxLength: 120,
        description: "Professional title, for example a consultant or specialist designation.",
      },
      specialization: {
        bsonType: "string",
        minLength: 1,
        maxLength: 120,
        description: "Primary medical specialization.",
      },
      qualifications: {
        bsonType: "array",
        minItems: 1,
        maxItems: 20,
        items: { bsonType: "string", minLength: 1, maxLength: 200 },
        description: "Degrees, certifications and other professional qualifications.",
      },
      experienceYears: {
        bsonType: "number",
        minimum: 0,
        maximum: 80,
        description: "Years of professional experience (0-80).",
      },
      consultationFee: {
        bsonType: "number",
        minimum: 0,
        description: "Consultation fee in the platform's configured currency; must not be negative.",
      },
      bio: {
        bsonType: "string",
        maxLength: 2000,
        description: "Short professional biography (may be empty, max 2000 characters).",
      },
      languages: {
        bsonType: "array",
        minItems: 1,
        maxItems: 20,
        items: { bsonType: "string", minLength: 1, maxLength: 60 },
        description: "Languages spoken by the doctor.",
      },
      clinicIds: {
        bsonType: "array",
        maxItems: 50,
        uniqueItems: true,
        items: { bsonType: "objectId" },
        description:
          "Unique ObjectIds referencing active clinics; may be empty until clinics are assigned.",
      },
      licenseNumber: {
        bsonType: "string",
        minLength: 1,
        maxLength: 100,
        description: "Medical license or registration number.",
      },
      licenseDocuments: {
        bsonType: "array",
        minItems: 1,
        maxItems: 10,
        items: { bsonType: "string", minLength: 1, maxLength: 2048 },
        description: "References (URLs or storage keys) to uploaded license documents.",
      },
      verificationStatus: {
        bsonType: "string",
        enum: [...DOCTOR_VERIFICATION_STATUSES],
        description: "Verification state: pending, approved or rejected.",
      },
      averageRating: {
        bsonType: "number",
        minimum: 0,
        maximum: 5,
        description: "Average review rating from 0 to 5.",
      },
      totalReviews: {
        bsonType: "number",
        minimum: 0,
        description: "Total number of reviews received; must not be negative.",
      },
      isAvailable: {
        bsonType: "bool",
        description: "Whether the doctor is currently available for appointments.",
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the profile was created.",
      },
      updatedAt: {
        bsonType: "date",
        description: "Timestamp of the most recent update.",
      },
    },
  },
};

export const doctorProfileIndexes: IndexDescription[] = [
  {
    key: { userId: 1 },
    name: "userId_1",
    unique: true,
  },
  {
    key: { specialization: 1 },
    name: "specialization_1",
  },
  {
    key: { verificationStatus: 1 },
    name: "verificationStatus_1",
  },
  {
    key: { clinicIds: 1 },
    name: "clinicIds_1",
  },
  // Available, approved doctor discovery, optionally narrowed by specialization.
  // Standalone specialization/verificationStatus filters keep their single-field indexes.
  {
    key: { isAvailable: 1, verificationStatus: 1, specialization: 1 },
    name: "isAvailable_1_verificationStatus_1_specialization_1",
  },
  // Public doctor search default sort (ESR: equality on verificationStatus, sort by averageRating + _id).
  {
    key: { verificationStatus: 1, averageRating: -1, _id: 1 },
    name: "verificationStatus_1_averageRating_-1__id_1",
  },
];
