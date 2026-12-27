import type { Document, IndexDescription, ObjectId } from "mongodb";

export const REVIEW_COLLECTION_NAME = "reviews";

export const REVIEW_MIN_RATING = 1;
export const REVIEW_MAX_RATING = 5;
export const REVIEW_COMMENT_MAX_LENGTH = 1000;
export const REVIEW_DEFAULT_IS_VISIBLE = true;

export interface ReviewDocument extends Document {
  _id: ObjectId;
  /** Reference to the Appointment document (_id in the appointments collection). */
  appointmentId: ObjectId;
  /** Reference to the patient User document (_id in the users collection). */
  patientId: ObjectId;
  /** Reference to the doctor User document (_id in the users collection). */
  doctorId: ObjectId;
  /** Integer rating from 1 to 5. */
  rating: number;
  comment?: string | null;
  isVisible: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateReviewInput {
  appointmentId: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  rating: number;
  comment?: string | null;
  isVisible?: boolean;
}

export const reviewCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "Review",
    required: [
      "appointmentId",
      "patientId",
      "doctorId",
      "rating",
      "isVisible",
      "createdAt",
      "updatedAt",
    ],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      appointmentId: {
        bsonType: "objectId",
        description: "Reference to the Appointment document (_id in the appointments collection).",
      },
      patientId: {
        bsonType: "objectId",
        description: "Reference to the patient User document (_id in the users collection).",
      },
      doctorId: {
        bsonType: "objectId",
        description: "Reference to the doctor User document (_id in the users collection).",
      },
      rating: {
        bsonType: "int",
        minimum: REVIEW_MIN_RATING,
        maximum: REVIEW_MAX_RATING,
        description: "Integer rating from 1 to 5.",
      },
      comment: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: REVIEW_COMMENT_MAX_LENGTH,
        description: `Optional review comment, or null (max ${REVIEW_COMMENT_MAX_LENGTH} characters).`,
      },
      isVisible: {
        bsonType: "bool",
        description: "Whether the review is visible; createReview() defaults it to true.",
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the review was created.",
      },
      updatedAt: {
        bsonType: "date",
        description: "Timestamp of the most recent update.",
      },
    },
  },
};

export const reviewIndexes: IndexDescription[] = [
  {
    key: { appointmentId: 1 },
    name: "appointmentId_1",
    unique: true,
  },
  {
    key: { doctorId: 1, rating: -1 },
    name: "doctorId_1_rating_-1",
  },
  {
    key: { patientId: 1, createdAt: -1 },
    name: "patientId_1_createdAt_-1",
  },
];
