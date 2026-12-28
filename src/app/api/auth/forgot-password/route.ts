import { NextResponse } from 'next/server';
import { requestPasswordReset } from '../../../../server/auth/authService.ts';
import { checkRateLimit, getClientIp } from '../../../../server/auth/rateLimit.ts';
import { apiError, ensureRepositoryReady, readSanitizedJson } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const ip = getClientIp(request);
    const rl = await checkRateLimit({
      key: `forgot:${ip}`,
      maxAttempts: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many password reset requests. Try again in ${rl.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const body = await readSanitizedJson<{ email?: string }>(request);
    const url = new URL(request.url);
    const origin =
      process.env.APP_URL ||
      request.headers.get('origin') ||
      `${url.protocol}//${url.host}`;

    const result = await requestPasswordReset({
      email: String(body?.email ?? ''),
      origin,
    });

    return NextResponse.json({
      message:
        'If an account exists for that email, a single-use password reset link has been sent (expires in 1 hour).',
      ...(result.devResetUrl ? { devResetUrl: result.devResetUrl } : {}),
    });
  } catch (err) {
    return apiError(err, 'Unable to process password reset request', 500);
  }
}
