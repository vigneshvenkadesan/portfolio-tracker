import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  readSanitizedJson,
  resolveOwnerId,
} from '../../../../server/lib/apiHelpers.ts';
import type { SipScheduleDoc } from '../../../../shared/types.ts';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const ownerId = resolveOwnerId();
    const body = await readSanitizedJson<Partial<SipScheduleDoc>>(request);
    const updated = await repository.updateSipSchedule(id, ownerId, body ?? {});
    if (!updated) {
      return NextResponse.json({ error: 'SIP schedule not found' }, { status: 404 });
    }
    return NextResponse.json(updated);
  } catch (err) {
    return apiError(err, 'Failed to update SIP schedule', 400);
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const ownerId = resolveOwnerId();
    const ok = await repository.deleteSipSchedule(id, ownerId);
    if (!ok) {
      return NextResponse.json({ error: 'SIP schedule not found' }, { status: 404 });
    }
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return apiError(err, 'Failed to delete SIP schedule', 500);
  }
}
