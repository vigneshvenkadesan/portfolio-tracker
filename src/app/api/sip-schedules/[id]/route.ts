import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
} from '../../../../server/lib/apiHelpers.ts';
import type { SipScheduleDoc } from '../../../../shared/types.ts';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const { id } = await context.params;
    const body = await readSanitizedJson<Partial<SipScheduleDoc>>(request);
    const updated = await repository.updateSipSchedule(id, auth.userId, body ?? {});
    if (!updated) {
      return NextResponse.json({ error: 'SIP schedule not found' }, { status: 404 });
    }
    return NextResponse.json(updated);
  } catch (err) {
    return apiError(err, 'Failed to update SIP schedule', 400);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const { id } = await context.params;
    const ok = await repository.deleteSipSchedule(id, auth.userId);
    if (!ok) {
      return NextResponse.json({ error: 'SIP schedule not found' }, { status: 404 });
    }
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return apiError(err, 'Failed to delete SIP schedule', 500);
  }
}
