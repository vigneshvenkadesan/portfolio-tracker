import { NextResponse } from 'next/server';
import { repository } from '../../../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady } from '../../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const projection = await repository.getGoalProjection(id);
    if (!projection) {
      return NextResponse.json({ error: 'Goal not found' }, { status: 404 });
    }
    return NextResponse.json(projection);
  } catch (err) {
    return apiError(err, 'Failed to calculate projection', 500);
  }
}
