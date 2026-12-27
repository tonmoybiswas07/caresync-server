import dotenv from "dotenv";

dotenv.config({ quiet: true });

function readOptional(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function readRequired(name: string): string {
  const value = readOptional(name);
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function readPort(name: string, fallback: number): number {
  const value = readOptional(name);
  if (!value) {
    return fallback;
  }

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid ${name}: expected an integer between 1 and 65535`);
  }
  return port;
}

function readList(name: string): string[] {
  const value = readOptional(name);
  if (!value) {
    return [];
  }
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

const nodeEnv = readOptional("NODE_ENV") ?? "development";
const corsOrigins = readList("CORS_ORIGIN");

if (corsOrigins.length === 0) {
  throw new Error("Missing required environment variable: CORS_ORIGIN");
}

export const env = {
  nodeEnv,
  isProduction: nodeEnv === "production",
  port: readPort("PORT", 5000),
  mongoUri: readRequired("MONGODB_URI"),
  mongoDbName: readOptional("MONGODB_DB_NAME") ?? "caresync",
  corsOrigins,
} as const;
