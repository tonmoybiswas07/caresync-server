import type { RequestHandler } from "express";
import { ApiError } from "../utils/api-error.js";

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
  maxBuckets?: number;
}

const DEFAULT_MAX_BUCKETS = 10_000;

/**
 * Lightweight in-memory fixed-window rate limiter keyed by client IP.
 * Suitable for single-instance protection on auth endpoints; horizontally
 * scaled deployments should pair or replace this with a shared store (e.g. Redis).
 */
export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const {
    windowMs,
    maxRequests,
    message = "Too many requests, please try again later",
    maxBuckets = DEFAULT_MAX_BUCKETS,
  } = options;
  const buckets = new Map<string, RateLimitBucket>();

  function pruneExpired(now: number): void {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }

  return (request, response, next) => {
    const now = Date.now();
    const key = request.ip ?? request.socket.remoteAddress ?? "unknown";

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (buckets.size >= maxBuckets) {
        pruneExpired(now);
      }
      if (buckets.size >= maxBuckets) {
        // Evict the oldest bucket to keep memory strictly bounded.
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, maxRequests - bucket.count);
    const resetSeconds = Math.ceil((bucket.resetAt - now) / 1000);

    response.setHeader("X-RateLimit-Limit", String(maxRequests));
    response.setHeader("X-RateLimit-Remaining", String(remaining));
    response.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > maxRequests) {
      response.setHeader("Retry-After", String(Math.max(1, resetSeconds)));
      next(
        new ApiError(429, message, {
          errors: [{ code: "RATE_LIMIT_EXCEEDED", message }],
        }),
      );
      return;
    }

    next();
  };
}

export const authRegisterRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: "Too many registration attempts, please try again later",
});

export const authLoginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: "Too many login attempts, please try again later",
});
