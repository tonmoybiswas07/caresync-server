import type { Db, ObjectId } from "mongodb";
import { env } from "../../config/env.js";
import {
  createUser,
  getUserCollection,
  type UserDocument,
  type UserRole,
  type UserStatus,
} from "../user/user.model.js";
import { signAccessToken } from "../../security/jwt.js";
import { getDummyPasswordHash, hashPassword, verifyPassword } from "../../security/password.js";
import { ApiError } from "../../utils/api-error.js";
import type { LoginRequestInput, RegisterRequestInput } from "./auth.validation.js";

export interface SafeUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  profileImage: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LoginResult {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: string;
  user: SafeUser;
}

export interface AuthServiceDependencies {
  database?: Db;
  jwtSecret?: string;
  jwtExpiresIn?: string;
  jwtExpiresInSeconds?: number;
  nowSeconds?: number;
}

const MONGO_DUPLICATE_KEY_ERROR_CODE = 11000;

function hasMongoErrorCode(error: unknown, code: number): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "number" &&
    error.code === code
  );
}

/**
 * Explicit allow-list projection ensuring `passwordHash` is never returned in API responses.
 */
export function toSafeUser(user: UserDocument): SafeUser {
  return {
    id: user._id.toHexString(),
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    profileImage: user.profileImage ?? null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

/**
 * Registers a new public user account. Always assigns the `patient` role and
 * `active` status regardless of request payload contents.
 */
export async function registerUser(
  input: RegisterRequestInput,
  deps: AuthServiceDependencies = {},
): Promise<SafeUser> {
  const email = input.email.trim().toLowerCase();
  const users = getUserCollection(deps.database);

  const existing = await users.findOne({ email }, { projection: { _id: 1 } });
  if (existing) {
    throw ApiError.conflict("An account with this email already exists", [
      {
        field: "email",
        code: "EMAIL_ALREADY_EXISTS",
        message: "An account with this email already exists",
      },
    ]);
  }

  const passwordHash = await hashPassword(input.password);

  try {
    const user = await createUser(
      {
        name: input.name,
        email,
        passwordHash,
        // Public registration can only create patient accounts.
        role: "patient",
        status: "active",
      },
      deps.database,
    );
    return toSafeUser(user);
  } catch (error) {
    if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
      throw ApiError.conflict("An account with this email already exists", [
        {
          field: "email",
          code: "EMAIL_ALREADY_EXISTS",
          message: "An account with this email already exists",
        },
      ]);
    }
    throw error;
  }
}

/**
 * Authenticates a user by email and password, rejects inactive/suspended accounts,
 * and returns a signed HS256 access token with safe user details.
 * Uses a dummy hash comparison when the email is unknown to avoid leaking account existence.
 */
export async function loginUser(
  input: LoginRequestInput,
  deps: AuthServiceDependencies = {},
): Promise<LoginResult> {
  const email = input.email.trim().toLowerCase();
  const user = await getUserCollection(deps.database).findOne(
    { email },
    {
      projection: {
        _id: 1,
        name: 1,
        email: 1,
        passwordHash: 1,
        role: 1,
        status: 1,
        profileImage: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    },
  );

  if (!user) {
    await verifyPassword(input.password, await getDummyPasswordHash());
    throw ApiError.unauthorized("Invalid email or password");
  }

  const passwordValid = await verifyPassword(input.password, user.passwordHash);
  if (!passwordValid) {
    throw ApiError.unauthorized("Invalid email or password");
  }

  if (user.status !== "active") {
    throw ApiError.forbidden("Account is inactive or suspended");
  }

  const secret = deps.jwtSecret ?? env.jwtAccessSecret;
  const expiresIn = deps.jwtExpiresIn ?? env.jwtAccessExpiresIn;
  const expiresInSeconds = deps.jwtExpiresInSeconds ?? env.jwtAccessExpiresInSeconds;

  const accessToken = signAccessToken(
    { userId: user._id.toHexString(), role: user.role },
    { secret, expiresInSeconds, nowSeconds: deps.nowSeconds },
  );

  return {
    accessToken,
    tokenType: "Bearer",
    expiresIn,
    user: toSafeUser(user),
  };
}

/**
 * Fetches the authenticated user's safe profile using a projection that
 * explicitly excludes `passwordHash`.
 */
export async function getCurrentUser(
  userId: ObjectId,
  deps: AuthServiceDependencies = {},
): Promise<SafeUser> {
  const user = await getUserCollection(deps.database).findOne(
    { _id: userId },
    { projection: { passwordHash: 0 } },
  );

  if (!user || user.status !== "active") {
    throw ApiError.unauthorized("Authentication required");
  }

  return toSafeUser(user);
}
