import { createHmac, timingSafeEqual } from "node:crypto";
import { ObjectId } from "mongodb";
import { USER_ROLES, type UserRole } from "../modules/user/user.schema.js";
import { ApiError } from "../utils/api-error.js";

export const JWT_ALGORITHM = "HS256";
export const JWT_ISSUER = "caresync-api";
export const MIN_JWT_SECRET_LENGTH = 32;
export const DEFAULT_JWT_ACCESS_EXPIRES_IN = "15m";

const DURATION_PATTERN = /^(\d+)([smhd])$/i;
const MAX_DURATION_SECONDS = 30 * 24 * 60 * 60; // 30 days
const MAX_CLOCK_SKEW_SECONDS = 60;

const UNIT_SECONDS: Record<string, number> = {
  s: 1,
  m: 60,
  h: 60 * 60,
  d: 24 * 60 * 60,
};

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  iss: string;
  iat: number;
  exp: number;
}

export interface SignAccessTokenOptions {
  secret: string;
  expiresInSeconds: number;
  nowSeconds?: number;
}

export interface VerifyAccessTokenOptions {
  secret: string;
  nowSeconds?: number;
}

/**
 * Parses a duration string such as `15m`, `1h`, `7d`, or `900s` into positive seconds.
 */
export function parseDurationToSeconds(value: string): number {
  const trimmed = value.trim();
  const match = DURATION_PATTERN.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid JWT_ACCESS_EXPIRES_IN: expected a positive duration like 15m, 1h, 7d or 900s`,
    );
  }

  const amount = Number(match[1]);
  const unit = match[2]!.toLowerCase();
  const multiplier = UNIT_SECONDS[unit];
  if (!Number.isInteger(amount) || amount <= 0 || !multiplier) {
    throw new Error("Invalid JWT_ACCESS_EXPIRES_IN: duration must be positive");
  }

  const seconds = amount * multiplier;
  if (!Number.isSafeInteger(seconds) || seconds > MAX_DURATION_SECONDS) {
    throw new Error("Invalid JWT_ACCESS_EXPIRES_IN: duration must not exceed 30d");
  }
  return seconds;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(input: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input + "=".repeat((4 - (input.length % 4)) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(base64, "base64").toString("utf8");
}

function computeSignature(signingInput: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(signingInput).digest();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertValidSecret(secret: string): void {
  if (typeof secret !== "string" || secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `Invalid JWT secret: must be at least ${MIN_JWT_SECRET_LENGTH} characters long`,
    );
  }
}

/**
 * Signs a standard RFC 7519 HS256 JWT access token containing only safe claims
 * (`sub`, `role`, `iss`, `iat`, `exp`).
 */
export function signAccessToken(
  input: { userId: string; role: UserRole },
  options: SignAccessTokenOptions,
): string {
  assertValidSecret(options.secret);
  if (!ObjectId.isValid(input.userId)) {
    throw new Error("Cannot sign access token: invalid userId");
  }
  if (!(USER_ROLES as readonly string[]).includes(input.role)) {
    throw new Error("Cannot sign access token: invalid role");
  }
  if (!Number.isInteger(options.expiresInSeconds) || options.expiresInSeconds <= 0) {
    throw new Error("Cannot sign access token: expiresInSeconds must be a positive integer");
  }

  const iat = Math.floor(options.nowSeconds ?? Date.now() / 1000);
  const exp = iat + options.expiresInSeconds;

  const header = base64UrlEncode(JSON.stringify({ alg: JWT_ALGORITHM, typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: input.userId,
      role: input.role,
      iss: JWT_ISSUER,
      iat,
      exp,
    } satisfies AccessTokenPayload),
  );
  const signingInput = `${header}.${payload}`;
  const signature = base64UrlEncode(computeSignature(signingInput, options.secret));

  return `${signingInput}.${signature}`;
}

/**
 * Verifies an HS256 JWT access token signature, algorithm, expiration, and claims.
 * Throws `ApiError.unauthorized` with a safe message on any failure and never
 * logs or echoes the token or secret.
 */
export function verifyAccessToken(
  token: string,
  options: VerifyAccessTokenOptions,
): AccessTokenPayload {
  assertValidSecret(options.secret);

  if (typeof token !== "string" || token.length === 0) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  const decodedHeader = base64UrlDecode(headerPart);
  const decodedPayload = base64UrlDecode(payloadPart);
  if (!decodedHeader || !decodedPayload || !/^[A-Za-z0-9_-]+$/.test(signaturePart)) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(decodedHeader);
    payload = JSON.parse(decodedPayload);
  } catch {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  if (
    !isPlainObject(header) ||
    header.alg !== JWT_ALGORITHM ||
    header.typ !== "JWT"
  ) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  const expectedSig = computeSignature(`${headerPart}.${payloadPart}`, options.secret);
  const paddedSig = signaturePart + "=".repeat((4 - (signaturePart.length % 4)) % 4);
  const providedSig = Buffer.from(paddedSig.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (
    providedSig.length !== expectedSig.length ||
    !timingSafeEqual(providedSig, expectedSig)
  ) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  if (!isPlainObject(payload)) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  const { sub, role, iss, iat, exp } = payload;
  if (
    typeof sub !== "string" ||
    !/^[0-9a-fA-F]{24}$/.test(sub) ||
    typeof role !== "string" ||
    !(USER_ROLES as readonly string[]).includes(role) ||
    iss !== JWT_ISSUER ||
    typeof iat !== "number" ||
    !Number.isInteger(iat) ||
    typeof exp !== "number" ||
    !Number.isInteger(exp) ||
    exp <= iat
  ) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  const nowSeconds = Math.floor(options.nowSeconds ?? Date.now() / 1000);
  if (iat > nowSeconds + MAX_CLOCK_SKEW_SECONDS) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }
  if (exp <= nowSeconds) {
    throw ApiError.unauthorized("Authentication token has expired");
  }

  return {
    sub,
    role: role as UserRole,
    iss,
    iat,
    exp,
  };
}
