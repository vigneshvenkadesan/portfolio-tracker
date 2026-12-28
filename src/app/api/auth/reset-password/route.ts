import { NextResponse } from 'next/server';
import { AuthError, resetPasswordWithToken } from '../../../../server/auth/authService.ts';
import { apiError, ensureRepositoryReady, readSanitizedJson } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const body = await readSanitizedJson<{ token?: string; password?: string }>(request);
    await resetPasswordWithToken({
      token: String(body?.token ?? ''),
      newPassword: String(body?.password ?? ''),
    });
    return NextResponse.json({
      reset: true,
      message: 'Your password has been updated. Please sign in with your new password.',
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return apiError(err, 'Password reset failed', 500);
  }
}
