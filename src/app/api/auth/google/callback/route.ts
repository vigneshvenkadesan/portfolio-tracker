import { NextResponse } from 'next/server';
import { findOrCreateGoogleUser } from '../../../../../server/auth/authService.ts';
import {
  buildSessionCookieOptions,
  GOOGLE_STATE_COOKIE_NAME,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
} from '../../../../../server/auth/crypto.ts';
import { ensureRepositoryReady } from '../../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

function resolveOrigin(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && /^https?:\/\/[^/\s]+/i.test(configured)) {
    return configured.replace(/\/$/, '');
  }
  const url = new URL(request.url);
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() || url.protocol.replace(':', '');
  const host = request.headers.get('x-forwarded-host')?.split(',')[0].trim() || url.host;
  return `${proto}://${host}`.replace(/\/$/, '');
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = resolveOrigin(request);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const errorParam = url.searchParams.get('error');

  if (errorParam || !code || !state) {
    return NextResponse.redirect(`${origin}/login?error=google_cancelled`);
  }

  const storedState = parseCookieHeader(request.headers.get('cookie'), GOOGLE_STATE_COOKIE_NAME);
  if (!storedState || storedState !== state) {
    return NextResponse.redirect(`${origin}/login?error=google_state_mismatch`);
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(`${origin}/login?error=google_not_configured`);
  }

  try {
    await ensureRepositoryReady();
    const redirectUri = `${origin}/api/auth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) {
      return NextResponse.redirect(`${origin}/login?error=google_token_failed`);
    }
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return NextResponse.redirect(`${origin}/login?error=google_token_missing`);
    }

    const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userRes.ok) {
      return NextResponse.redirect(`${origin}/login?error=google_profile_failed`);
    }
    const profile = (await userRes.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
      email_verified?: boolean;
    };

    if (!profile.sub || !profile.email) {
      return NextResponse.redirect(`${origin}/login?error=google_profile_incomplete`);
    }

    const { sessionToken } = await findOrCreateGoogleUser({
      sub: profile.sub,
      email: profile.email,
      name: profile.name || profile.email.split('@')[0],
      picture: profile.picture ?? null,
      emailVerified: Boolean(profile.email_verified),
      userAgent: request.headers.get('user-agent') ?? '',
    });

    const response = NextResponse.redirect(`${origin}/`);
    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, buildSessionCookieOptions());
    response.cookies.set(GOOGLE_STATE_COOKIE_NAME, '', buildSessionCookieOptions(0));
    return response;
  } catch (err) {
    console.error('[GlidePath Google OAuth] Callback error:', err);
    return NextResponse.redirect(`${origin}/login?error=google_auth_failed`);
  }
}
