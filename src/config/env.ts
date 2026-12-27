import dotenv from "dotenv";
import {
  DEFAULT_JWT_ACCESS_EXPIRES_IN,
  MIN_JWT_SECRET_LENGTH,
  parseDurationToSeconds,
} from "../security/jwt.js";

dotenv.config({ quiet: true });

export const NODE_ENVIRONMENTS = ["development", "test", "production"] as const;
export type NodeEnvironment = (typeof NODE_ENVIRONMENTS)[number];

export interface AppEnv {
  readonly nodeEnv: NodeEnvironment;
  readonly isProduction: boolean;
  readonly port: number;
  readonly mongoUri: string;
  readonly mongoDbName: string;
  readonly corsOrigins: readonly string[];
  readonly corsCredentials: boolean;
  readonly jwtAccessSecret: string;
  readonly jwtAccessExpiresIn: string;
  readonly jwtAccessExpiresInSeconds: number;
  readonly sslcommerzStoreId?: string;
  readonly sslcommerzStorePassword?: string;
  readonly sslcommerzBaseUrl: string;
  readonly clientUrl: string;
  readonly serverUrl: string;
}

function readOptional(source: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = source[name]?.trim();
  return value ? value : undefined;
}

function readRequired(source: NodeJS.ProcessEnv, name: string): string {
  const value = readOptional(source, name);
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function readNodeEnv(source: NodeJS.ProcessEnv): NodeEnvironment {
  const value = readOptional(source, "NODE_ENV") ?? "development";
  if (!(NODE_ENVIRONMENTS as readonly string[]).includes(value)) {
    throw new Error(
      `Invalid NODE_ENV: expected one of ${NODE_ENVIRONMENTS.join(", ")}`,
    );
  }
  return value as NodeEnvironment;
}

function readPort(source: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = readOptional(source, name);
  if (!value) {
    return fallback;
  }

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid ${name}: expected an integer between 1 and 65535`);
  }
  return port;
}

function readBoolean(source: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const value = readOptional(source, name)?.toLowerCase();
  if (!value) {
    return fallback;
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  throw new Error(`Invalid ${name}: expected "true" or "false"`);
}

function normalizeOrigin(origin: string): string {
  return origin === "*" ? "*" : origin.replace(/\/+$/, "");
}

function readList(source: NodeJS.ProcessEnv, name: string): string[] {
  const value = readOptional(source, name);
  if (!value) {
    return [];
  }
  return value
    .split(",")
    .map((item) => normalizeOrigin(item.trim()))
    .filter(Boolean);
}

function readJwtAccessSecret(source: NodeJS.ProcessEnv): string {
  const secret = readRequired(source, "JWT_ACCESS_SECRET");
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `Invalid JWT_ACCESS_SECRET: must be at least ${MIN_JWT_SECRET_LENGTH} characters long`,
    );
  }
  return secret;
}

function readUrl(source: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const raw = readOptional(source, name) ?? fallback;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid ${name}: expected a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${name}: expected http:// or https:// URL`);
  }
  return raw.replace(/\/+$/, "");
}

/**
 * Validates and normalizes server environment variables without printing secret values.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const nodeEnv = readNodeEnv(source);
  const corsOrigins = readList(source, "CORS_ORIGIN");
  const corsCredentials = readBoolean(source, "CORS_CREDENTIALS", false);

  if (corsOrigins.length === 0) {
    throw new Error("Missing required environment variable: CORS_ORIGIN");
  }
  if (corsCredentials && corsOrigins.includes("*")) {
    throw new Error(
      "Invalid CORS configuration: wildcard '*' origin cannot be used when CORS_CREDENTIALS is true",
    );
  }

  const jwtAccessSecret = readJwtAccessSecret(source);
  const jwtAccessExpiresIn =
    readOptional(source, "JWT_ACCESS_EXPIRES_IN") ?? DEFAULT_JWT_ACCESS_EXPIRES_IN;
  const jwtAccessExpiresInSeconds = parseDurationToSeconds(jwtAccessExpiresIn);
  const port = readPort(source, "PORT", 5001);

  return {
    nodeEnv,
    isProduction: nodeEnv === "production",
    port,
    mongoUri: readRequired(source, "MONGODB_URI"),
    mongoDbName: readOptional(source, "MONGODB_DB_NAME") ?? "caresync",
    corsOrigins,
    corsCredentials,
    jwtAccessSecret,
    jwtAccessExpiresIn,
    jwtAccessExpiresInSeconds,
    sslcommerzStoreId: readOptional(source, "SSLCOMMERZ_STORE_ID"),
    sslcommerzStorePassword: readOptional(source, "SSLCOMMERZ_STORE_PASSWORD"),
    sslcommerzBaseUrl: readUrl(
      source,
      "SSLCOMMERZ_BASE_URL",
      "https://sandbox.sslcommerz.com",
    ),
    clientUrl: readUrl(source, "CLIENT_URL", "http://localhost:3000"),
    serverUrl: readUrl(source, "SERVER_URL", `http://localhost:${port}`),
  };
}

export const env: AppEnv = loadEnv();
