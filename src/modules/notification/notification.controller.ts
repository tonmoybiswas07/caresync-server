import type { Request, Response } from "express";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  deleteMyNotification,
  getMyNotificationById,
  getMyUnreadNotificationCount,
  listMyNotifications,
  markAllMyNotificationsRead,
  sendSystemNotification,
  setMyNotificationReadState,
  type NotificationServiceDependencies,
} from "./notification.service.js";
import {
  validateCreateSystemNotificationInput,
  validateListNotificationsQuery,
  validateNotificationIdParam,
} from "./notification.validation.js";

function requireAuthenticatedUser(request: Request) {
  if (!request.user) {
    throw ApiError.unauthorized("Authentication required");
  }
  return request.user;
}

export function createNotificationControllers(
  deps: NotificationServiceDependencies = {},
) {
  const listMine = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const query = validateListNotificationsQuery(request.query as Record<string, unknown>);
    const result = await listMyNotifications(user.userId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Notifications retrieved",
      data: { notifications: result.notifications },
      meta: result.meta,
    });
  });

  const unreadCount = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const count = await getMyUnreadNotificationCount(user.userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Unread notification count retrieved",
      data: { unreadCount: count },
      meta: null,
    });
  });

  const getById = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const notificationId = validateNotificationIdParam(request.params.id);
    const notification = await getMyNotificationById(notificationId, user.userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Notification retrieved",
      data: { notification },
      meta: null,
    });
  });

  const markRead = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const notificationId = validateNotificationIdParam(request.params.id);
    const notification = await setMyNotificationReadState(
      notificationId,
      user.userId,
      true,
      deps,
    );

    sendSuccess(response, {
      statusCode: 200,
      message: "Notification marked as read",
      data: { notification },
      meta: null,
    });
  });

  const markUnread = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const notificationId = validateNotificationIdParam(request.params.id);
    const notification = await setMyNotificationReadState(
      notificationId,
      user.userId,
      false,
      deps,
    );

    sendSuccess(response, {
      statusCode: 200,
      message: "Notification marked as unread",
      data: { notification },
      meta: null,
    });
  });

  const markAllRead = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const result = await markAllMyNotificationsRead(user.userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "All notifications marked as read",
      data: result,
      meta: null,
    });
  });

  const remove = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const notificationId = validateNotificationIdParam(request.params.id);
    const result = await deleteMyNotification(notificationId, user.userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Notification deleted successfully",
      data: result,
      meta: null,
    });
  });

  const createSystem = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const input = validateCreateSystemNotificationInput(request.body);
    const notification = await sendSystemNotification(user.userId, input, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "System notification sent",
      data: { notification },
      meta: null,
    });
  });

  return {
    listMine,
    unreadCount,
    getById,
    markRead,
    markUnread,
    markAllRead,
    remove,
    createSystem,
  };
}

export const notificationControllers = createNotificationControllers();
