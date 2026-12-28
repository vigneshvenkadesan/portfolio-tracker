import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
} from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const body = await readSanitizedJson<Record<string, unknown>>(request);
    const asOfDate =
      typeof body?.asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.asOfDate)
        ? body.asOfDate
        : new Date().toISOString().slice(0, 10);
    const result = await repository.runDueSipSchedules(asOfDate, auth.userId);
    return NextResponse.json(result);
  } catch (err) {
    return apiError(err, 'Failed to run SIP scheduler', 500);
  }
}
