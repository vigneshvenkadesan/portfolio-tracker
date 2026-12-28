import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady, guardApiRoute } from '../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const summary = await repository.getDashboardSummary(auth.userId);
    return NextResponse.json(summary);
  } catch (err) {
    return apiError(err, 'Failed to load dashboard', 500);
  }
}
