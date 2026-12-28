import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady, guardApiRoute } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    await repository.resetToSeedData(auth.userId);
    return NextResponse.json({ reset: true });
  } catch (err) {
    return apiError(err, 'Reset failed', 500);
  }
}
