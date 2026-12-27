import dotenv from "dotenv";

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

  return {
    nodeEnv,
    isProduction: nodeEnv === "production",
    port: readPort(source, "PORT", 5001),
    mongoUri: readRequired(source, "MONGODB_URI"),
    mongoDbName: readOptional(source, "MONGODB_DB_NAME") ?? "caresync",
    corsOrigins,
    corsCredentials,
  };
}

export const env: AppEnv = loadEnv();
