import type { Request, Response } from "express";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  changeMyPassword,
  deactivateUser,
  getUserProfileById,
  listUsers,
  updateMyAvatar,
  updateMyProfile,
  updateUserStatus,
  type UserServiceDependencies,
} from "./user.service.js";
import {
  validateChangePasswordInput,
  validateListUsersQuery,
  validateUpdateAvatarInput,
  validateUpdateMyProfileInput,
  validateUpdateUserStatusInput,
  validateUserIdParam,
} from "./user.validation.js";

function requireAuthenticatedUserId(request: Request) {
  if (!request.user) {
    throw ApiError.unauthorized("Authentication required");
  }
  return request.user.userId;
}

export function createUserControllers(deps: UserServiceDependencies = {}) {
  const getMe = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const user = await getUserProfileById(userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "User profile retrieved",
      data: { user },
      meta: null,
    });
  });

  const patchMe = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const input = validateUpdateMyProfileInput(request.body);
    const user = await updateMyProfile(userId, input, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Profile updated successfully",
      data: { user },
      meta: null,
    });
  });

  const patchMyPassword = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const input = validateChangePasswordInput(request.body);
    await changeMyPassword(userId, input, deps);

    sendSuccess(response, {
      statusCode: 200,
      message:
        "Password updated successfully. Stateless access tokens remain valid until expiration; sign in again on other devices.",
      data: { passwordChanged: true },
      meta: null,
    });
  });

  const patchMyAvatar = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const input = validateUpdateAvatarInput(request.body);
    const user = await updateMyAvatar(userId, input, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Profile image updated successfully",
      data: { user },
      meta: null,
    });
  });

  const getAllUsers = asyncHandler(async (request: Request, response: Response) => {
    const query = validateListUsersQuery(request.query as Record<string, unknown>);
    const result = await listUsers(query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Users retrieved",
      data: { users: result.users },
      meta: result.meta,
    });
  });

  const getUserById = asyncHandler(async (request: Request, response: Response) => {
    const userId = validateUserIdParam(request.params.id);
    const user = await getUserProfileById(userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "User retrieved",
      data: { user },
      meta: null,
    });
  });

  const patchUserStatus = asyncHandler(async (request: Request, response: Response) => {
    const userId = validateUserIdParam(request.params.id);
    const input = validateUpdateUserStatusInput(request.body);
    const user = await updateUserStatus(userId, input.status, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "User status updated successfully",
      data: { user },
      meta: null,
    });
  });

  const deactivateUserById = asyncHandler(async (request: Request, response: Response) => {
    const userId = validateUserIdParam(request.params.id);
    const user = await deactivateUser(userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "User deactivated successfully",
      data: { user },
      meta: null,
    });
  });

  return {
    getMe,
    patchMe,
    patchMyPassword,
    patchMyAvatar,
    getAllUsers,
    getUserById,
    patchUserStatus,
    deactivateUserById,
  };
}

export const userControllers = createUserControllers();
