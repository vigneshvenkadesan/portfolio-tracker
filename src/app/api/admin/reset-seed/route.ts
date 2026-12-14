import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    await ensureRepositoryReady();
    await repository.resetToSeedData();
    return NextResponse.json({ reset: true });
  } catch (err) {
    return apiError(err, 'Reset failed', 500);
  }
}
