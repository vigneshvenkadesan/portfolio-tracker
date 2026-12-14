import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  readSanitizedJson,
  resolveOwnerId,
} from '../../../server/lib/apiHelpers.ts';
import type { SipScheduleDoc } from '../../../shared/types.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureRepositoryReady();
    const ownerId = resolveOwnerId();
    const schedules = await repository.listSipSchedules(ownerId);
    return NextResponse.json(schedules);
  } catch (err) {
    return apiError(err, 'Failed to load SIP schedules', 500);
  }
}

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const ownerId = resolveOwnerId();
    const body = await readSanitizedJson<Partial<SipScheduleDoc>>(request);
    const created = await repository.createSipSchedule(ownerId, body ?? {});
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return apiError(err, 'Failed to create SIP schedule', 400);
  }
}
