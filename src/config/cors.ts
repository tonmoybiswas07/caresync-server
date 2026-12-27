import type { CorsOptions } from "cors";
import { ApiError } from "../utils/api-error.js";
import { env } from "./env.js";

const DEFAULT_ALLOWED_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const DEFAULT_ALLOWED_HEADERS = ["Content-Type", "Authorization"];

/**
 * Builds CORS options from an explicit origin allow-list.
 * Disallows wildcard origins whenever credentials are enabled.
 */
export function createCorsOptions(
  allowedOrigins: readonly string[],
  credentials = false,
): CorsOptions {
  if (credentials && allowedOrigins.includes("*")) {
    throw new Error(
      "Invalid CORS configuration: wildcard '*' origin cannot be used when credentials are enabled",
    );
  }

  const normalizedAllowedOrigins = allowedOrigins.map((origin) =>
    origin === "*" ? "*" : origin.replace(/\/+$/, ""),
  );

  return {
    origin(origin, callback) {
      // Requests without an Origin header (curl, server-to-server, same-origin) are allowed.
      if (!origin) {
        callback(null, true);
        return;
      }

      const normalizedRequestOrigin = origin.replace(/\/+$/, "");
      const allowWildcard = !credentials && normalizedAllowedOrigins.includes("*");
      if (allowWildcard || normalizedAllowedOrigins.includes(normalizedRequestOrigin)) {
        callback(null, true);
        return;
      }

      callback(ApiError.forbidden("Origin is not allowed by CORS"));
    },
    credentials,
    methods: DEFAULT_ALLOWED_METHODS,
    allowedHeaders: DEFAULT_ALLOWED_HEADERS,
    optionsSuccessStatus: 204,
  };
}

export const corsOptions: CorsOptions = createCorsOptions(env.corsOrigins, env.corsCredentials);
