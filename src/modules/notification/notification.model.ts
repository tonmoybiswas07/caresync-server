import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { containsSensitiveContent } from "../../security/sensitive-content.js";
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
const MAX_ACTION_URL_DECODE_PASSES = 3;
const HTML_TAG_PATTERN = /<[^>]*>/;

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
  if (trimmed.length === 0 || trimmed.length > maxLength || HTML_TAG_PATTERN.test(trimmed)) {
    throw new NotificationValidationError(
      code,
      field,
      `${field} must be a non-empty plain-text string (max ${maxLength} characters).`,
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

function invalidActionUrl(): NotificationValidationError {
  return new NotificationValidationError(
    "INVALID_ACTION_URL",
    "actionUrl",
    "actionUrl must be a safe internal path beginning with a single '/' (for example /appointments/123), or null.",
  );
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isUnsafeActionPath(path: string): boolean {
  return (
    path.includes("//") ||
    path.includes("\\") ||
    hasControlCharacter(path) ||
    /[\s?#]/.test(path) ||
    path.split("/").some((segment) => segment === "." || segment === "..")
  );
}

/**
 * Repeatedly decodes the path portion (bounded to avoid decode loops) so
 * percent-encoded separators, dot segments and control characters cannot
 * smuggle an external/protocol-relative URL or traversal path past the
 * raw-string pattern checks.
 */
function hasUnsafeDecodedActionPath(pathOnly: string): boolean {
  let current = pathOnly;
  for (let pass = 0; pass < MAX_ACTION_URL_DECODE_PASSES; pass += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return true;
    }
    if (decoded === current) {
      return false;
    }
    if (isUnsafeActionPath(decoded)) {
      return true;
    }
    current = decoded;
  }
  // Still changing after the decode cap: conservatively reject.
  return true;
}

function normalizeActionUrl(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw invalidActionUrl();
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? "";
  const hasUnsafePath =
    trimmed.length > NOTIFICATION_ACTION_URL_MAX_LENGTH ||
    !NOTIFICATION_ACTION_URL_REGEX.test(trimmed) ||
    isUnsafeActionPath(pathOnly) ||
    hasUnsafeDecodedActionPath(pathOnly);

  if (hasUnsafePath) {
    throw invalidActionUrl();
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

/**
 * Best-effort content guard for notification text. Notifications should use
 * short generic templates; full payment card numbers, credential assignments
 * and private keys must never be embedded in title or message.
 */
function assertNoSensitiveContent(
  text: string,
  field: "title" | "message",
): void {
  if (containsSensitiveContent(text)) {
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
