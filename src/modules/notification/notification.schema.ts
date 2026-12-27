import type { Document, IndexDescription, ObjectId } from "mongodb";

export const NOTIFICATION_COLLECTION_NAME = "notifications";

/** Centralized list of supported notification event types. */
export const NOTIFICATION_TYPES = [
  "appointment_booked",
  "appointment_confirmed",
  "appointment_cancelled",
  "appointment_rescheduled",
  "appointment_completed",
  "prescription_created",
  "payment_success",
  "payment_failed",
  "review_received",
  "doctor_verification",
  "system",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Supported related entity model names for optional notification references. */
export const NOTIFICATION_RELATED_MODELS = [
  "Appointment",
  "Prescription",
  "Payment",
  "Review",
] as const;
export type NotificationRelatedModel = (typeof NOTIFICATION_RELATED_MODELS)[number];

export const NOTIFICATION_DEFAULT_IS_READ = false;
export const NOTIFICATION_TITLE_MAX_LENGTH = 200;
export const NOTIFICATION_MESSAGE_MAX_LENGTH = 2000;
export const NOTIFICATION_ACTION_URL_MAX_LENGTH = 2048;

/** Required text fields must contain at least one non-whitespace character. */
export const NOTIFICATION_NON_BLANK_PATTERN = "\\S";

/**
 * Internal application paths only: must start with a single "/" and may
 * contain URI path/query/fragment characters. External URLs, protocol-relative
 * URLs ("//host"), dot path segments ("." / ".."), backslashes, whitespace and
 * control characters are rejected.
 */
export const NOTIFICATION_ACTION_URL_PATTERN =
  "^(?!.*(?:^|/)\\.\\.?(?:[/?#]|$))/(?!/)[A-Za-z0-9._~!$&'()*+,;=:@%/?#-]*$";

export interface NotificationDocument extends Document {
  _id: ObjectId;
  /** Reference to the recipient User document (_id in the users collection). */
  recipientId: ObjectId;
  /** Optional reference to the acting User document (_id in the users collection). */
  senderId?: ObjectId | null;
  type: NotificationType;
  title: string;
  message: string;
  /** Optional reference to a related entity document. */
  relatedId?: ObjectId | null;
  relatedModel?: NotificationRelatedModel | null;
  /** Optional safe internal application path (for example /appointments/123). */
  actionUrl?: string | null;
  isRead: boolean;
  /** Timestamp when the notification was marked as read; consistent with isRead. */
  readAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateNotificationInput {
  recipientId: ObjectId;
  senderId?: ObjectId | null;
  type: NotificationType;
  title: string;
  message: string;
  relatedId?: ObjectId | null;
  relatedModel?: NotificationRelatedModel | null;
  actionUrl?: string | null;
  isRead?: boolean;
  readAt?: Date | null;
}

export const notificationCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "Notification",
    required: [
      "recipientId",
      "type",
      "title",
      "message",
      "isRead",
      "createdAt",
      "updatedAt",
    ],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      recipientId: {
        bsonType: "objectId",
        description:
          "Reference to the recipient User document (_id in the users collection).",
      },
      senderId: {
        bsonType: ["objectId", "null"],
        description:
          "Optional reference to the acting User document (_id in the users collection), or null.",
      },
      type: {
        bsonType: "string",
        enum: [...NOTIFICATION_TYPES],
        description: "Notification event type from the centralized supported list.",
      },
      title: {
        bsonType: "string",
        minLength: 1,
        maxLength: NOTIFICATION_TITLE_MAX_LENGTH,
        pattern: NOTIFICATION_NON_BLANK_PATTERN,
        description: `Short notification title; required, non-blank, max ${NOTIFICATION_TITLE_MAX_LENGTH} characters. Must not contain sensitive data.`,
      },
      message: {
        bsonType: "string",
        minLength: 1,
        maxLength: NOTIFICATION_MESSAGE_MAX_LENGTH,
        pattern: NOTIFICATION_NON_BLANK_PATTERN,
        description: `Notification body; required, non-blank, max ${NOTIFICATION_MESSAGE_MAX_LENGTH} characters. Must not contain passwords, payment credentials, card data or sensitive medical details.`,
      },
      relatedId: {
        bsonType: ["objectId", "null"],
        description: "Optional reference to the related entity document, or null.",
      },
      relatedModel: {
        bsonType: ["string", "null"],
        enum: [...NOTIFICATION_RELATED_MODELS, null],
        description:
          "Optional related entity model name: Appointment, Prescription, Payment or Review, or null.",
      },
      actionUrl: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: NOTIFICATION_ACTION_URL_MAX_LENGTH,
        pattern: NOTIFICATION_ACTION_URL_PATTERN,
        description:
          "Optional safe internal application path beginning with a single '/' (for example /appointments/123), or null. External and protocol-relative URLs are not allowed.",
      },
      isRead: {
        bsonType: "bool",
        description: "Whether the notification has been read; createNotification() defaults it to false.",
      },
      readAt: {
        bsonType: ["date", "null"],
        description:
          "Timestamp when the notification was marked as read. Required when isRead is true and must be null when isRead is false.",
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the notification was created.",
      },
      updatedAt: {
        bsonType: "date",
        description: "Timestamp of the most recent update.",
      },
    },
  },
  // JSON Schema cannot compare fields, so enforce readAt/isRead consistency at write time.
  $expr: {
    $or: [
      {
        $and: [
          { $eq: ["$isRead", false] },
          { $eq: [{ $ifNull: ["$readAt", null] }, null] },
        ],
      },
      {
        $and: [
          { $eq: ["$isRead", true] },
          { $ne: [{ $ifNull: ["$readAt", null] }, null] },
        ],
      },
    ],
  },
};

export const notificationIndexes: IndexDescription[] = [
  {
    key: { recipientId: 1, createdAt: -1 },
    name: "recipientId_1_createdAt_-1",
  },
  {
    key: { recipientId: 1, isRead: 1, createdAt: -1 },
    name: "recipientId_1_isRead_1_createdAt_-1",
  },
  {
    key: { senderId: 1 },
    name: "senderId_1",
  },
];
