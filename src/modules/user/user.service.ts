import type { Db, Filter, ObjectId } from "mongodb";
import { hashPassword, verifyPassword } from "../../security/password.js";
import { ApiError } from "../../utils/api-error.js";
import { toSafeUser, type SafeUser } from "../auth/auth.service.js";
import { getUserCollection, type UserDocument, type UserStatus } from "./user.model.js";
import type {
  ChangePasswordInput,
  ListUsersQuery,
  UpdateAvatarInput,
  UpdateMyProfileInput,
} from "./user.validation.js";

export interface UserServiceDependencies {
  database?: Db;
}

export interface PaginatedUsersResult {
  users: SafeUser[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function assertNotLastActiveAdmin(
  database: Db | undefined,
  targetUser: Pick<UserDocument, "_id" | "role" | "status">,
  nextStatus: UserStatus,
): Promise<void> {
  if (
    targetUser.role === "admin" &&
    targetUser.status === "active" &&
    nextStatus !== "active"
  ) {
    const activeAdminCount = await getUserCollection(database).countDocuments({
      role: "admin",
      status: "active",
    });
    if (activeAdminCount <= 1) {
      throw ApiError.conflict("Cannot deactivate or suspend the last active administrator", [
        {
          code: "LAST_ACTIVE_ADMIN",
          message: "At least one active administrator account must remain",
        },
      ]);
    }
  }
}

export async function getUserProfileById(
  userId: ObjectId,
  deps: UserServiceDependencies = {},
): Promise<SafeUser> {
  const user = await getUserCollection(deps.database).findOne(
    { _id: userId },
    { projection: { passwordHash: 0 } },
  );

  if (!user) {
    throw ApiError.notFound("User not found", [
      { field: "id", code: "USER_NOT_FOUND", message: "User not found" },
    ]);
  }

  return toSafeUser(user);
}

export async function updateMyProfile(
  userId: ObjectId,
  input: UpdateMyProfileInput,
  deps: UserServiceDependencies = {},
): Promise<SafeUser> {
  const setFields: Partial<Pick<UserDocument, "name" | "profileImage" | "updatedAt">> = {
    updatedAt: new Date(),
  };

  if (input.name !== undefined) {
    setFields.name = input.name;
  }
  if (input.profileImage !== undefined) {
    setFields.profileImage = input.profileImage;
  }

  const updated = await getUserCollection(deps.database).findOneAndUpdate(
    { _id: userId },
    { $set: setFields },
    { returnDocument: "after", projection: { passwordHash: 0 } },
  );

  if (!updated) {
    throw ApiError.notFound("User not found", [
      { code: "USER_NOT_FOUND", message: "User not found" },
    ]);
  }

  return toSafeUser(updated);
}

export async function updateMyAvatar(
  userId: ObjectId,
  input: UpdateAvatarInput,
  deps: UserServiceDependencies = {},
): Promise<SafeUser> {
  return updateMyProfile(userId, { profileImage: input.profileImage }, deps);
}

export async function changeMyPassword(
  userId: ObjectId,
  input: ChangePasswordInput,
  deps: UserServiceDependencies = {},
): Promise<void> {
  const users = getUserCollection(deps.database);
  const user = await users.findOne(
    { _id: userId },
    { projection: { _id: 1, passwordHash: 1, status: 1 } },
  );

  if (!user) {
    throw ApiError.notFound("User not found", [
      { code: "USER_NOT_FOUND", message: "User not found" },
    ]);
  }

  const currentValid = await verifyPassword(input.currentPassword, user.passwordHash);
  if (!currentValid) {
    throw ApiError.unauthorized("Current password is incorrect", [
      {
        field: "currentPassword",
        code: "INVALID_CURRENT_PASSWORD",
        message: "Current password is incorrect",
      },
    ]);
  }

  const newPasswordHash = await hashPassword(input.newPassword);
  await users.findOneAndUpdate(
    { _id: userId },
    { $set: { passwordHash: newPasswordHash, updatedAt: new Date() } },
    { returnDocument: "after", projection: { _id: 1 } },
  );
}

export async function listUsers(
  query: ListUsersQuery,
  deps: UserServiceDependencies = {},
): Promise<PaginatedUsersResult> {
  const filter: Filter<UserDocument> = {};

  if (query.role) {
    filter.role = query.role;
  }
  if (query.status) {
    filter.status = query.status;
  }
  if (query.search) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [{ name: pattern }, { email: pattern }];
  }

  const usersCollection = getUserCollection(deps.database);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    usersCollection.countDocuments(filter),
    usersCollection
      .find(filter, { projection: { passwordHash: 0 } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    users: docs.map((doc) => toSafeUser(doc)),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function updateUserStatus(
  targetUserId: ObjectId,
  status: UserStatus,
  deps: UserServiceDependencies = {},
): Promise<SafeUser> {
  const users = getUserCollection(deps.database);
  const existing = await users.findOne(
    { _id: targetUserId },
    { projection: { _id: 1, role: 1, status: 1 } },
  );

  if (!existing) {
    throw ApiError.notFound("User not found", [
      { field: "id", code: "USER_NOT_FOUND", message: "User not found" },
    ]);
  }

  await assertNotLastActiveAdmin(deps.database, existing, status);

  const updated = await users.findOneAndUpdate(
    { _id: targetUserId },
    { $set: { status, updatedAt: new Date() } },
    { returnDocument: "after", projection: { passwordHash: 0 } },
  );

  if (!updated) {
    throw ApiError.notFound("User not found", [
      { field: "id", code: "USER_NOT_FOUND", message: "User not found" },
    ]);
  }

  return toSafeUser(updated);
}

/**
 * Soft-deactivates a user by setting `status: "inactive"` while preserving the
 * document and all historical appointment/payment/prescription/review references.
 */
export async function deactivateUser(
  targetUserId: ObjectId,
  deps: UserServiceDependencies = {},
): Promise<SafeUser> {
  return updateUserStatus(targetUserId, "inactive", deps);
}
