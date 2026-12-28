import { NextResponse } from 'next/server';
import { revokeSession } from '../../../../server/auth/authService.ts';
import {
  buildSessionCookieOptions,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
} from '../../../../server/auth/crypto.ts';
import { ensureRepositoryReady } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  await ensureRepositoryReady();
  const token = parseCookieHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  await revokeSession(token);
  const response = NextResponse.json({ loggedOut: true });
  response.cookies.set(SESSION_COOKIE_NAME, '', buildSessionCookieOptions(0));
  return response;
}
