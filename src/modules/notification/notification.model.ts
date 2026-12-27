import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { getUserCollection } from "../user/user.model.js";
import {
  NOTIFICATION_ACTION_URL_MAX_LENGTH,
  NOTIFICATION_ACTION_URL_PATTERN,
  NOTIFICATION_COLLECTION_NAME,
  NOTIFICATION_DEFAULT_IS_READ,
  NOTIFICATION_MESSAGE_MAX_LENGTH,
  NOTIFICATION_RELATED_MODELS,
  NOTIFICATION_TITLE_MAX_LENGTH,
  NOTIFICATION_TYPES,
  notificationCollectionValidator,
  notificationIndexes,
  type CreateNotificationInput,
  type NotificationDocument,
  type NotificationRelatedModel,
} from "./notification.schema.js";

export {
  NOTIFICATION_ACTION_URL_MAX_LENGTH,
  NOTIFICATION_ACTION_URL_PATTERN,
  NOTIFICATION_COLLECTION_NAME,
  NOTIFICATION_DEFAULT_IS_READ,
  NOTIFICATION_MESSAGE_MAX_LENGTH,
  NOTIFICATION_NON_BLANK_PATTERN,
  NOTIFICATION_RELATED_MODELS,
  NOTIFICATION_TITLE_MAX_LENGTH,
  NOTIFICATION_TYPES,
  notificationCollectionValidator,
  notificationIndexes,
} from "./notification.schema.js";
export type {
  CreateNotificationInput,
  NotificationDocument,
  NotificationRelatedModel,
  NotificationType,
} from "./notification.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;
const NOTIFICATION_ACTION_URL_REGEX = new RegExp(NOTIFICATION_ACTION_URL_PATTERN);
const CREDENTIAL_ASSIGNMENT_PATTERN =
  /\b(?:password|passwd|pwd|passcode|cvv2?|cvc2?|security\s*code|pin|api[\s_-]?key|private[\s_-]?key|secret|access[\s_-]?token|refresh[\s_-]?token|authorization)\b\s*(?:is|[:=])\s*\S+/i;
const PRIVATE_KEY_MARKER_PATTERN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const DIGIT_RUN_PATTERN = /\d(?:[ -]?\d){12,18}/g;

export const NOTIFICATION_VALIDATION_ERROR_CODES = [
  "INVALID_RECIPIENT_ID",
  "INVALID_SENDER_ID",
  "INVALID_TYPE",
  "INVALID_TITLE",
  "INVALID_MESSAGE",
  "INVALID_RELATED_ID",
  "INVALID_RELATED_MODEL",
  "INVALID_ACTION_URL",
  "INVALID_IS_READ",
  "INVALID_READ_AT",
  "SENSITIVE_CONTENT",
  "RECIPIENT_NOT_FOUND",
  "SENDER_NOT_FOUND",
] as const;
export type NotificationValidationErrorCode =
  (typeof NOTIFICATION_VALIDATION_ERROR_CODES)[number];

export type NotificationValidationField = keyof CreateNotificationInput;

/** Error thrown when notification input fails validation before reaching MongoDB. */
export class NotificationValidationError extends Error {
  readonly code: NotificationValidationErrorCode;
  readonly field: NotificationValidationField;

  constructor(
    code: NotificationValidationErrorCode,
    field: NotificationValidationField,
    message: string,
  ) {
    super(message);
    this.name = "NotificationValidationError";
    this.code = code;
    this.field = field;
  }
}

type NotificationObjectIdField = "recipientId" | "senderId" | "relatedId";

const OBJECT_ID_ERROR_CODES: Record<NotificationObjectIdField, NotificationValidationErrorCode> = {
  recipientId: "INVALID_RECIPIENT_ID",
  senderId: "INVALID_SENDER_ID",
  relatedId: "INVALID_RELATED_ID",
};

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Notification model.",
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

function validateObjectId(value: unknown, field: NotificationObjectIdField): ObjectId {
  if (!(value instanceof ObjectId)) {
    throw new NotificationValidationError(
      OBJECT_ID_ERROR_CODES[field],
      field,
      `${field} must be a valid MongoDB ObjectId.`,
    );
  }
  return value;
}

function normalizeOptionalObjectId(
  value: unknown,
  field: "senderId" | "relatedId",
): ObjectId | null {
  if (value === undefined || value === null) {
    return null;
  }
  return validateObjectId(value, field);
}

function validateType(value: unknown): NotificationDocument["type"] {
  if (
    typeof value !== "string" ||
    !NOTIFICATION_TYPES.includes(value as NotificationDocument["type"])
  ) {
    throw new NotificationValidationError(
      "INVALID_TYPE",
      "type",
      `type must be one of: ${NOTIFICATION_TYPES.join(", ")}.`,
    );
  }
  return value as NotificationDocument["type"];
}

function normalizeRequiredText(
  value: unknown,
  code: "INVALID_TITLE" | "INVALID_MESSAGE",
  field: "title" | "message",
  maxLength: number,
): string {
  if (typeof value !== "string") {
    throw new NotificationValidationError(
      code,
      field,
      `${field} must be a non-empty string (max ${maxLength} characters).`,
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw new NotificationValidationError(
      code,
      field,
      `${field} must be a non-empty string (max ${maxLength} characters).`,
    );
  }
  return trimmed;
}

function normalizeRelatedModel(value: unknown): NotificationRelatedModel | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (
    typeof value !== "string" ||
    !NOTIFICATION_RELATED_MODELS.includes(value as NotificationRelatedModel)
  ) {
    throw new NotificationValidationError(
      "INVALID_RELATED_MODEL",
      "relatedModel",
      `relatedModel must be one of: ${NOTIFICATION_RELATED_MODELS.join(", ")}, or null.`,
    );
  }
  return value as NotificationRelatedModel;
}

function normalizeActionUrl(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new NotificationValidationError(
      "INVALID_ACTION_URL",
      "actionUrl",
      "actionUrl must be a safe internal path beginning with a single '/' (for example /appointments/123), or null.",
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? "";
  const hasUnsafePath =
    trimmed.length > NOTIFICATION_ACTION_URL_MAX_LENGTH ||
    !NOTIFICATION_ACTION_URL_REGEX.test(trimmed) ||
    pathOnly.includes("//") ||
    pathOnly.split("/").some((segment) => segment === "." || segment === "..");

  if (hasUnsafePath) {
    throw new NotificationValidationError(
      "INVALID_ACTION_URL",
      "actionUrl",
      "actionUrl must be a safe internal path beginning with a single '/' (for example /appointments/123), or null.",
    );
  }
  return trimmed;
}

function normalizeIsRead(value: unknown): boolean {
  if (value === undefined) {
    return NOTIFICATION_DEFAULT_IS_READ;
  }
  if (typeof value !== "boolean") {
    throw new NotificationValidationError(
      "INVALID_IS_READ",
      "isRead",
      "isRead must be a boolean.",
    );
  }
  return value;
}

function normalizeReadAt(value: unknown, isRead: boolean): Date | null {
  if (value === undefined || value === null) {
    if (isRead) {
      throw new NotificationValidationError(
        "INVALID_READ_AT",
        "readAt",
        "readAt is required when isRead is true.",
      );
    }
    return null;
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new NotificationValidationError(
      "INVALID_READ_AT",
      "readAt",
      "readAt must be a valid Date or null.",
    );
  }
  if (!isRead) {
    throw new NotificationValidationError(
      "INVALID_READ_AT",
      "readAt",
      "readAt must be null when isRead is false.",
    );
  }
  return new Date(value.getTime());
}

function passesLuhnCheck(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    const digit = digits.charCodeAt(index) - 48;
    let value = digit;
    if (shouldDouble) {
      value *= 2;
      if (value > 9) {
        value -= 9;
      }
    }
    sum += value;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/**
 * Best-effort content guard for notification text. Notifications should use
 * short generic templates; full payment card numbers, credential assignments
 * and private keys must never be embedded in title or message.
 */
function containsSensitiveNotificationContent(text: string): boolean {
  if (
    CREDENTIAL_ASSIGNMENT_PATTERN.test(text) ||
    PRIVATE_KEY_MARKER_PATTERN.test(text)
  ) {
    return true;
  }

  for (const match of text.matchAll(DIGIT_RUN_PATTERN)) {
    const digits = match[0].replace(/[ -]/g, "");
    if (digits.length >= 13 && digits.length <= 19 && passesLuhnCheck(digits)) {
      return true;
    }
  }
  return false;
}

function assertNoSensitiveContent(
  text: string,
  field: "title" | "message",
): void {
  if (containsSensitiveNotificationContent(text)) {
    throw new NotificationValidationError(
      "SENSITIVE_CONTENT",
      field,
      `${field} must not contain payment card numbers, credentials or other sensitive data.`,
    );
  }
}

async function validateNotificationUsers(
  database: Db,
  recipientId: ObjectId,
  senderId: ObjectId | null,
): Promise<void> {
  const recipient = await getUserCollection(database).findOne(
    { _id: recipientId },
    { projection: { _id: 1 } },
  );
  if (!recipient) {
    throw new NotificationValidationError(
      "RECIPIENT_NOT_FOUND",
      "recipientId",
      "recipientId does not reference an existing User.",
    );
  }

  if (senderId !== null) {
    const sender = await getUserCollection(database).findOne(
      { _id: senderId },
      { projection: { _id: 1 } },
    );
    if (!sender) {
      throw new NotificationValidationError(
        "SENDER_NOT_FOUND",
        "senderId",
        "senderId does not reference an existing User.",
      );
    }
  }
}

async function ensureNotificationCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: NOTIFICATION_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

  try {
    await database.createCollection<NotificationDocument>(NOTIFICATION_COLLECTION_NAME, {
      validator: notificationCollectionValidator,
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

export function getNotificationCollection(
  database?: Db,
): Collection<NotificationDocument> {
  return resolveDatabase(database).collection<NotificationDocument>(
    NOTIFICATION_COLLECTION_NAME,
  );
}

/**
 * Creates the notifications collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializeNotificationModel(
  database?: Db,
): Promise<Collection<NotificationDocument>> {
  const db = resolveDatabase(database);
  await ensureNotificationCollection(db);

  const collection = getNotificationCollection(db);
  await collection.createIndexes(notificationIndexes);
  return collection;
}

/**
 * Inserts a new notification after validating the recipient and optional
 * references, centralized type, title/message, related model, safe internal
 * actionUrl and read state. recipientId must reference an existing User, and
 * senderId when provided must also reference an existing User. isRead defaults
 * to false; readAt must be null when unread and a valid Date when isRead is
 * true. Optional text is trimmed and empty values are stored as null.
 * Notifications store only generic message text and references; no profile
 * copy or arbitrary metadata is persisted.
 */
export async function createNotification(
  input: CreateNotificationInput,
  database?: Db,
): Promise<NotificationDocument> {
  const db = resolveDatabase(database);

  const recipientId = validateObjectId(input.recipientId, "recipientId");
  const senderId = normalizeOptionalObjectId(input.senderId, "senderId");
  const type = validateType(input.type);
  const title = normalizeRequiredText(
    input.title,
    "INVALID_TITLE",
    "title",
    NOTIFICATION_TITLE_MAX_LENGTH,
  );
  const message = normalizeRequiredText(
    input.message,
    "INVALID_MESSAGE",
    "message",
    NOTIFICATION_MESSAGE_MAX_LENGTH,
  );

  assertNoSensitiveContent(title, "title");
  assertNoSensitiveContent(message, "message");

  const relatedId = normalizeOptionalObjectId(input.relatedId, "relatedId");
  const relatedModel = normalizeRelatedModel(input.relatedModel);
  const actionUrl = normalizeActionUrl(input.actionUrl);
  const isRead = normalizeIsRead(input.isRead);
  const readAt = normalizeReadAt(input.readAt, isRead);

  await validateNotificationUsers(db, recipientId, senderId);

  const now = new Date();
  const notification: NotificationDocument = {
    _id: new ObjectId(),
    recipientId,
    senderId,
    type,
    title,
    message,
    relatedId,
    relatedModel,
    actionUrl,
    isRead,
    readAt,
    createdAt: now,
    updatedAt: now,
  };

  await getNotificationCollection(db).insertOne(notification);
  return notification;
}
