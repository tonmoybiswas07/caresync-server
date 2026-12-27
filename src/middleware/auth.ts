import type { RequestHandler } from "express";
import { ObjectId, type Db } from "mongodb";
import { env } from "../config/env.js";
import { getUserCollection, type UserRole } from "../modules/user/user.model.js";
import { verifyAccessToken } from "../security/jwt.js";
import { ApiError } from "../utils/api-error.js";

export interface AuthenticatedUser {
  id: string;
  userId: ObjectId;
  name: string;
  email: string;
  role: UserRole;
  status: "active";
  profileImage: string | null;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthenticatedUser;
  }
}

export interface AuthenticateOptions {
  database?: Db;
  jwtSecret?: string;
  nowSeconds?: () => number;
}

function extractBearerToken(authorizationHeader: string | undefined): string {
  if (!authorizationHeader) {
    throw ApiError.unauthorized("Authentication required");
  }

  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== "bearer" || !parts[1]) {
    throw ApiError.unauthorized("Invalid authorization header format");
  }

  return parts[1];
}

/**
 * Factory for authentication middleware. Verifies the Bearer JWT, confirms the
 * user still exists and is active in MongoDB, verifies the role claim matches
 * the stored role, and attaches a safe user context (without `passwordHash`).
 */
export function createAuthenticate(options: AuthenticateOptions = {}): RequestHandler {
  return async (request, _response, next) => {
    try {
      const token = extractBearerToken(request.headers.authorization);
      const secret = options.jwtSecret ?? env.jwtAccessSecret;
      const nowSeconds = options.nowSeconds ? options.nowSeconds() : undefined;

      const payload = verifyAccessToken(token, { secret, nowSeconds });
      const userId = new ObjectId(payload.sub);

      const user = await getUserCollection(options.database).findOne(
        { _id: userId },
        {
          projection: {
            _id: 1,
            name: 1,
            email: 1,
            role: 1,
            status: 1,
            profileImage: 1,
          },
        },
      );

      if (!user) {
        throw ApiError.unauthorized("Authentication required");
      }
      if (user.status !== "active") {
        throw ApiError.unauthorized("Account is not active");
      }
      if (user.role !== payload.role) {
        throw ApiError.unauthorized("Authentication token is no longer valid");
      }

      request.user = {
        id: user._id.toHexString(),
        userId: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: "active",
        profileImage: user.profileImage ?? null,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Default authentication middleware backed by application env and singleton DB. */
export const authenticate: RequestHandler = createAuthenticate();

/**
 * Role-based authorization middleware. Requires `authenticate` to run first.
 * Returns 401 if unauthenticated and 403 if the authenticated user lacks one
 * of the allowed roles. Never treats operators as administrators implicitly.
 */
export function authorize(...allowedRoles: UserRole[]): RequestHandler {
  return (request, _response, next) => {
    if (!request.user) {
      next(ApiError.unauthorized("Authentication required"));
      return;
    }

    if (!allowedRoles.includes(request.user.role)) {
      next(ApiError.forbidden("You do not have permission to access this resource"));
      return;
    }

    next();
  };
}
