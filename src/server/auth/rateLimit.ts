import { isMongoConnected } from '../lib/mongodb.ts';
import { AuthRateLimitModel } from '../models/schemas.ts';

interface MemoryBucket {
  count: number;
  resetAt: number;
}

const memoryStore = new Map<string, MemoryBucket>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Extracts client IP address safely from Vercel / proxy request headers.
 */
export function getClientIp(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) {
    return fwd.split(',')[0].trim();
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

/**
 * Checks and increments a fixed-window rate limit counter backed by MongoDB TTL documents
 * (falling back to in-memory map in local JSON mode).
 */
export async function checkRateLimit(params: {
  key: string;
  maxAttempts: number;
  windowMs: number;
}): Promise<RateLimitResult> {
  const now = Date.now();
  const { key, maxAttempts, windowMs } = params;

  if (isMongoConnected()) {
    const existing = await AuthRateLimitModel.findOne({ key }).lean();
    if (!existing || new Date(existing.resetAt).getTime() <= now) {
      const resetAt = new Date(now + windowMs);
      await AuthRateLimitModel.findOneAndUpdate(
        { key },
        { $set: { count: 1, resetAt } },
        { upsert: true, new: true }
      );
      return {
        allowed: true,
        remaining: Math.max(0, maxAttempts - 1),
        retryAfterSeconds: 0,
      };
    }

    const updated = await AuthRateLimitModel.findOneAndUpdate(
      { key },
      { $inc: { count: 1 } },
      { new: true }
    ).lean();
    const count = Number(updated?.count ?? 1);
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((new Date(existing.resetAt).getTime() - now) / 1000)
    );
    return {
      allowed: count <= maxAttempts,
      remaining: Math.max(0, maxAttempts - count),
      retryAfterSeconds: count <= maxAttempts ? 0 : retryAfterSeconds,
    };
  }

  const bucket = memoryStore.get(key);
  if (!bucket || bucket.resetAt <= now) {
    memoryStore.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, maxAttempts - 1), retryAfterSeconds: 0 };
  }

  bucket.count += 1;
  memoryStore.set(key, bucket);
  const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  return {
    allowed: bucket.count <= maxAttempts,
    remaining: Math.max(0, maxAttempts - bucket.count),
    retryAfterSeconds: bucket.count <= maxAttempts ? 0 : retryAfterSeconds,
  };
}

/**
 * Resets a rate-limit bucket after a successful authentication.
 */
export async function clearRateLimit(key: string): Promise<void> {
  memoryStore.delete(key);
  if (isMongoConnected()) {
    await AuthRateLimitModel.deleteOne({ key });
  }
}
