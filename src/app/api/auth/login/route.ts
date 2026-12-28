import { NextResponse } from 'next/server';
import { AuthError, loginWithPassword } from '../../../../server/auth/authService.ts';
import { buildSessionCookieOptions, SESSION_COOKIE_NAME } from '../../../../server/auth/crypto.ts';
import { checkRateLimit, clearRateLimit, getClientIp } from '../../../../server/auth/rateLimit.ts';
import { apiError, ensureRepositoryReady, readSanitizedJson } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const body = await readSanitizedJson<{ email?: string; password?: string }>(request);
    const emailKey = String(body?.email ?? '').trim().toLowerCase().slice(0, 100);
    const ip = getClientIp(request);
    const rateKey = `login:${ip}:${emailKey}`;

    const rl = await checkRateLimit({
      key: rateKey,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many login attempts. Please wait ${rl.retryAfterSeconds}s and retry.` },
        { status: 429 }
      );
    }

    const { user, sessionToken } = await loginWithPassword({
      email: String(body?.email ?? ''),
      password: String(body?.password ?? ''),
      userAgent: request.headers.get('user-agent') ?? '',
    });

    await clearRateLimit(rateKey);

    const response = NextResponse.json({ user });
    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, buildSessionCookieOptions());
    return response;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return apiError(err, 'Login failed', 500);
  }
}
