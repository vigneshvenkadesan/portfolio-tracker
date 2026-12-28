import { NextResponse } from 'next/server';
import { AuthError, registerWithPassword } from '../../../../server/auth/authService.ts';
import { buildSessionCookieOptions, SESSION_COOKIE_NAME } from '../../../../server/auth/crypto.ts';
import { checkRateLimit, getClientIp } from '../../../../server/auth/rateLimit.ts';
import { apiError, ensureRepositoryReady, readSanitizedJson } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const ip = getClientIp(request);
    const rl = await checkRateLimit({
      key: `register:${ip}`,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many registration attempts. Try again in ${rl.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const body = await readSanitizedJson<{ name?: string; email?: string; password?: string }>(request);
    const { user, sessionToken } = await registerWithPassword({
      name: String(body?.name ?? ''),
      email: String(body?.email ?? ''),
      password: String(body?.password ?? ''),
      userAgent: request.headers.get('user-agent') ?? '',
    });

    const response = NextResponse.json({ user }, { status: 201 });
    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, buildSessionCookieOptions());
    return response;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return apiError(err, 'Registration failed', 500);
  }
}
