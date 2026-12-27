import type { Db, Filter, ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { ApiError } from "../../utils/api-error.js";
import {
  createNotification,
  getNotificationCollection,
  type CreateNotificationInput,
  type NotificationDocument,
  type NotificationRelatedModel,
  type NotificationType,
} from "./notification.model.js";
import type {
  CreateSystemNotificationInput,
  ListNotificationsQuery,
} from "./notification.validation.js";

export interface NotificationServiceDependencies {
  database?: Db;
  now?: () => Date;
}

export interface SafeNotification {
  id: string;
  recipientId: string;
  senderId: string | null;
  type: NotificationType;
  title: string;
  message: string;
  relatedId: string | null;
  relatedModel: NotificationRelatedModel | null;
  actionUrl: string | null;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedNotificationsResult {
  notifications: SafeNotification[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function resolveDb(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Notification service.",
    );
  }
  return db;
}

export function toSafeNotification(doc: NotificationDocument): SafeNotification {
  return {
    id: doc._id.toHexString(),
    recipientId: doc.recipientId.toHexString(),
    senderId: doc.senderId ? doc.senderId.toHexString() : null,
    type: doc.type,
    title: doc.title,
    message: doc.message,
    relatedId: doc.relatedId ? doc.relatedId.toHexString() : null,
    relatedModel: doc.relatedModel ?? null,
    actionUrl: doc.actionUrl ?? null,
    isRead: doc.isRead,
    readAt: doc.readAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Best-effort, idempotent notification emitter for domain events (booking,
 * payment, prescription, review). Deduplicates by `(recipientId, type, relatedId,
 * relatedModel)` so retried callbacks never create duplicate notifications, and
 * swallows errors so notification issues never fail a committed domain operation.
 */
export async function emitNotificationSafely(
  input: CreateNotificationInput,
  database?: Db,
): Promise<void> {
  try {
    const db = resolveDb(database);
    if (input.relatedId && input.relatedModel) {
      const existing = await getNotificationCollection(db).findOne(
        {
          recipientId: input.recipientId,
          type: input.type,
          relatedId: input.relatedId,
          relatedModel: input.relatedModel,
        },
        { projection: { _id: 1 } },
      );
      if (existing) {
        return;
      }
    }
    await createNotification(input, db);
  } catch {
    // Intentionally non-fatal: business operation already succeeded.
  }
}

export async function listMyNotifications(
  recipientId: ObjectId,
  query: ListNotificationsQuery,
  deps: NotificationServiceDependencies = {},
): Promise<PaginatedNotificationsResult> {
  const db = resolveDb(deps.database);
  const filter: Filter<NotificationDocument> = { recipientId };
  if (query.isRead !== undefined) {
    filter.isRead = query.isRead;
  }

  const collection = getNotificationCollection(db);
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
    notifications: docs.map(toSafeNotification),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function getMyUnreadNotificationCount(
  recipientId: ObjectId,
  deps: NotificationServiceDependencies = {},
): Promise<number> {
  const db = resolveDb(deps.database);
  return getNotificationCollection(db).countDocuments({
    recipientId,
    isRead: false,
  });
}

export async function getMyNotificationById(
  notificationId: ObjectId,
  recipientId: ObjectId,
  deps: NotificationServiceDependencies = {},
): Promise<SafeNotification> {
  const db = resolveDb(deps.database);
  const notification = await getNotificationCollection(db).findOne({ _id: notificationId });
  if (!notification) {
    throw ApiError.notFound("Notification not found", [
      { field: "id", code: "NOTIFICATION_NOT_FOUND", message: "Notification not found" },
    ]);
  }
  if (!notification.recipientId.equals(recipientId)) {
    throw ApiError.forbidden("You do not have permission to access this notification");
  }
  return toSafeNotification(notification);
}

export async function setMyNotificationReadState(
  notificationId: ObjectId,
  recipientId: ObjectId,
  isRead: boolean,
  deps: NotificationServiceDependencies = {},
): Promise<SafeNotification> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();
  const collection = getNotificationCollection(db);

  const existing = await collection.findOne({ _id: notificationId });
  if (!existing) {
    throw ApiError.notFound("Notification not found", [
      { field: "id", code: "NOTIFICATION_NOT_FOUND", message: "Notification not found" },
    ]);
  }
  if (!existing.recipientId.equals(recipientId)) {
    throw ApiError.forbidden("You do not have permission to modify this notification");
  }

  const updated = await collection.findOneAndUpdate(
    { _id: notificationId, recipientId },
    {
      $set: {
        isRead,
        readAt: isRead ? existing.readAt ?? now : null,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.notFound("Notification not found", [
      { field: "id", code: "NOTIFICATION_NOT_FOUND", message: "Notification not found" },
    ]);
  }
  return toSafeNotification(updated);
}

export async function markAllMyNotificationsRead(
  recipientId: ObjectId,
  deps: NotificationServiceDependencies = {},
): Promise<{ modifiedCount: number }> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();

  const result = await getNotificationCollection(db).updateMany(
    { recipientId, isRead: false },
    { $set: { isRead: true, readAt: now, updatedAt: now } },
  );

  return { modifiedCount: result.modifiedCount };
}

export async function deleteMyNotification(
  notificationId: ObjectId,
  recipientId: ObjectId,
  deps: NotificationServiceDependencies = {},
): Promise<{ deletedId: string }> {
  const db = resolveDb(deps.database);
  const collection = getNotificationCollection(db);

  const existing = await collection.findOne(
    { _id: notificationId },
    { projection: { _id: 1, recipientId: 1 } },
  );
  if (!existing) {
    throw ApiError.notFound("Notification not found", [
      { field: "id", code: "NOTIFICATION_NOT_FOUND", message: "Notification not found" },
    ]);
  }
  if (!existing.recipientId.equals(recipientId)) {
    throw ApiError.forbidden("You do not have permission to delete this notification");
  }

  await collection.deleteOne({ _id: notificationId, recipientId });
  return { deletedId: notificationId.toHexString() };
}

export async function sendSystemNotification(
  adminUserId: ObjectId,
  input: CreateSystemNotificationInput,
  deps: NotificationServiceDependencies = {},
): Promise<SafeNotification> {
  const db = resolveDb(deps.database);
  const created = await createNotification(
    {
      recipientId: input.recipientId,
      senderId: adminUserId,
      type: "system",
      title: input.title,
      message: input.message,
      actionUrl: input.actionUrl,
      isRead: false,
      readAt: null,
    },
    db,
  );
  return toSafeNotification(created);
}
