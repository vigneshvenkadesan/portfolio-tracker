import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  readSanitizedJson,
} from '../../../../server/lib/apiHelpers.ts';
import type { InvestmentDoc } from '../../../../shared/types.ts';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const body = await readSanitizedJson<Partial<InvestmentDoc>>(request);
    const updated = await repository.updateInvestment(id, body);
    if (!updated) {
      return NextResponse.json({ error: 'Investment not found' }, { status: 404 });
    }
    return NextResponse.json(updated);
  } catch (err) {
    return apiError(err, 'Failed to update investment', 400);
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const ok = await repository.deleteInvestment(id);
    if (!ok) {
      return NextResponse.json({ error: 'Investment not found' }, { status: 404 });
    }
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return apiError(err, 'Failed to delete investment', 500);
  }
}
