import { NextResponse } from 'next/server';
import { repository } from '../../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
} from '../../../../../server/lib/apiHelpers.ts';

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
    const ownerId = auth.userId;
    const body = await readSanitizedJson<Record<string, unknown>>(request);
    const status = body?.status;

    if (
      status !== 'EXECUTED' &&
      status !== 'PENDING' &&
      status !== 'SKIPPED' &&
      status !== 'MISSED'
    ) {
      return NextResponse.json(
        {
          error:
            'Valid execution status (EXECUTED, PENDING, SKIPPED, MISSED) is required',
        },
        { status: 400 }
      );
    }

    const updated = await repository.updateScheduledInvestmentStatus(id, ownerId, status, {
      amount: body?.amount !== undefined ? Number(body.amount) : undefined,
      nav: body?.nav !== undefined ? Number(body.nav) : undefined,
      units: body?.units !== undefined ? Number(body.units) : undefined,
      date:
        typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
          ? body.date
          : undefined,
      note: typeof body?.note === 'string' ? body.note.slice(0, 240) : undefined,
    });
    if (!updated) {
      return NextResponse.json({ error: 'Investment not found' }, { status: 404 });
    }
    return NextResponse.json(updated);
  } catch (err) {
    return apiError(err, 'Failed to update investment status', 400);
  }
}
