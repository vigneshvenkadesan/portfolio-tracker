import { NextResponse } from 'next/server';
import { deleteUserAccount } from '../../../../server/auth/authService.ts';
import { buildSessionCookieOptions, SESSION_COOKIE_NAME } from '../../../../server/auth/crypto.ts';
import { repository } from '../../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady, guardApiRoute } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;

    // Delete all financial data strictly scoped to the authenticated user (handles both MongoDB & local store)
    await repository.resetToSeedData(auth.userId);
    // Delete user account, sessions, and password reset tokens
    await deleteUserAccount(auth.userId);

    const response = NextResponse.json({ deleted: true });
    response.cookies.set(SESSION_COOKIE_NAME, '', buildSessionCookieOptions(0));
    return response;
  } catch (err) {
    return apiError(err, 'Failed to delete profile', 500);
  }
}
