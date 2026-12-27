import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";

const EMAIL_REGEX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const NAME_MAX_LENGTH = 100;
const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export interface RegisterRequestInput {
  name: string;
  email: string;
  password: string;
}

export interface LoginRequestInput {
  email: string;
  password: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validatePasswordComplexity(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Password must not exceed ${PASSWORD_MAX_LENGTH} characters`;
  }
  if (
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^A-Za-z0-9\s]/.test(password)
  ) {
    return "Password must include uppercase, lowercase, a number, and a special character";
  }
  return null;
}

/**
 * Validates and normalizes public registration payloads.
 * Explicitly rejects any caller-supplied `role` to prevent privilege escalation.
 */
export function validateRegisterInput(body: unknown): RegisterRequestInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];

  if (body.role !== undefined) {
    errors.push({
      field: "role",
      code: "ROLE_NOT_ALLOWED",
      message: "Role cannot be specified during public registration",
    });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length === 0 || name.length > NAME_MAX_LENGTH) {
    errors.push({
      field: "name",
      code: "INVALID_NAME",
      message: `Name is required and must be between 1 and ${NAME_MAX_LENGTH} characters`,
    });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length === 0 || email.length > EMAIL_MAX_LENGTH || !EMAIL_REGEX.test(email)) {
    errors.push({
      field: "email",
      code: "INVALID_EMAIL",
      message: "A valid email address is required",
    });
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (password.length === 0) {
    errors.push({
      field: "password",
      code: "INVALID_PASSWORD",
      message: "Password is required",
    });
  } else {
    const complexityIssue = validatePasswordComplexity(password);
    if (complexityIssue) {
      errors.push({
        field: "password",
        code: "WEAK_PASSWORD",
        message: complexityIssue,
      });
    }
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Registration validation failed", errors);
  }

  return { name, email, password };
}

/**
 * Validates and normalizes login payloads without running registration
 * password-complexity rules (so policy updates never lock out existing users).
 */
export function validateLoginInput(body: unknown): LoginRequestInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length === 0 || email.length > EMAIL_MAX_LENGTH || !EMAIL_REGEX.test(email)) {
    errors.push({
      field: "email",
      code: "INVALID_EMAIL",
      message: "A valid email address is required",
    });
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (password.length === 0 || password.length > PASSWORD_MAX_LENGTH) {
    errors.push({
      field: "password",
      code: "INVALID_PASSWORD",
      message: "Password is required",
    });
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Login validation failed", errors);
  }

  return { email, password };
}
