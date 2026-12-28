import { NextResponse } from 'next/server';
import { getSessionFromRequest } from '../../../../server/auth/authService.ts';
import { ensureRepositoryReady } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  await ensureRepositoryReady();
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  return NextResponse.json({ user: session.user });
}
