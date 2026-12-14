import { NextResponse } from 'next/server';
import { ensureRepositoryReady, apiError } from '../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const storageMode = await ensureRepositoryReady();
    return NextResponse.json({
      status: 'ok',
      storageMode,
      framework: 'nextjs',
    });
  } catch (err) {
    return apiError(err, 'Health check failed', 500);
  }
}
