import { NextResponse } from 'next/server';
import { DEFAULT_OWNER_ID, repository } from '../db/repository.ts';

/**
 * Resolves the workspace owner boundary on the server.
 */
export function resolveOwnerId(): string {
  return DEFAULT_OWNER_ID;
}

/**
 * Ensures the repository (MongoDB connection or fallback store) is initialized
 * before any API handler executes.
 */
export async function ensureRepositoryReady(): Promise<'mongodb' | 'local'> {
  return repository.init();
}

/**
 * Recursively strips MongoDB operator keys and prototype-pollution keys
 * from untrusted request objects.
 */
export function sanitizePlainObject<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePlainObject(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.startsWith('$') || k === '__proto__' || k === 'constructor' || k === 'prototype') {
        continue;
      }
      clean[k] = sanitizePlainObject(v);
    }
    return clean as T;
  }
  return value;
}

/**
 * Parses and sanitizes a JSON request body. Returns an empty object when the body is empty.
 */
export async function readSanitizedJson<T = Record<string, unknown>>(
  request: Request
): Promise<T> {
  const raw = await request.text();
  if (!raw.trim()) {
    return {} as T;
  }
  const parsed = JSON.parse(raw) as T;
  return sanitizePlainObject(parsed);
}

/**
 * Returns a consistent JSON error response and logs 5xx errors for Vercel runtime logs.
 */
export function apiError(err: unknown, fallbackMessage: string, status = 500): NextResponse {
  const message = err instanceof Error ? err.message : fallbackMessage;
  if (status >= 500) {
    console.error(`[GlidePath API ${status}] ${fallbackMessage}:`, err);
  }
  return NextResponse.json({ error: message || fallbackMessage }, { status });
}
