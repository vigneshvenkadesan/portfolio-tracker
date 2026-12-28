import { NextResponse } from 'next/server';
import {
  buildSessionCookieOptions,
  generateOpaqueToken,
  GOOGLE_STATE_COOKIE_NAME,
} from '../../../../server/auth/crypto.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const url = new URL(request.url);
  const origin = process.env.APP_URL || `${url.protocol}//${url.host}`;

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(`${origin}/login?error=google_not_configured`);
  }

  const state = generateOpaqueToken();
  const redirectUri = `${origin.replace(/\/$/, '')}/api/auth/google/callback`;
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('prompt', 'select_account');

  const response = NextResponse.redirect(authUrl.toString());
  response.cookies.set(GOOGLE_STATE_COOKIE_NAME, state, buildSessionCookieOptions(600));
  return response;
}
