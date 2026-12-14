import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady } from '../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureRepositoryReady();
    const summary = await repository.getDashboardSummary();
    return NextResponse.json(summary);
  } catch (err) {
    return apiError(err, 'Failed to load dashboard', 500);
  }
}
