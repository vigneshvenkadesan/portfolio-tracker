import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  readSanitizedJson,
} from '../../../../server/lib/apiHelpers.ts';
import type { GoalDoc } from '../../../../shared/types.ts';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const goal = await repository.getGoal(id);
    if (!goal) {
      return NextResponse.json({ error: 'Goal not found' }, { status: 404 });
    }
    return NextResponse.json(goal);
  } catch (err) {
    return apiError(err, 'Failed to fetch goal', 500);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const body = await readSanitizedJson<Partial<GoalDoc>>(request);
    const updated = await repository.updateGoal(id, body);
    if (!updated) {
      return NextResponse.json({ error: 'Goal not found' }, { status: 404 });
    }
    return NextResponse.json(updated);
  } catch (err) {
    return apiError(err, 'Failed to update goal', 400);
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const ok = await repository.deleteGoal(id);
    if (!ok) {
      return NextResponse.json({ error: 'Goal not found' }, { status: 404 });
    }
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return apiError(err, 'Failed to delete goal', 500);
  }
}
