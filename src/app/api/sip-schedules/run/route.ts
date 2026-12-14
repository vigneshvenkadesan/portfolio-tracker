import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  readSanitizedJson,
  resolveOwnerId,
} from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const ownerId = resolveOwnerId();
    const body = await readSanitizedJson<Record<string, unknown>>(request);
    const asOfDate =
      typeof body?.asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.asOfDate)
        ? body.asOfDate
        : new Date().toISOString().slice(0, 10);
    const result = await repository.runDueSipSchedules(asOfDate, ownerId);
    return NextResponse.json(result);
  } catch (err) {
    return apiError(err, 'Failed to run SIP scheduler', 500);
  }
}
