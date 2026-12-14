import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  readSanitizedJson,
} from '../../../server/lib/apiHelpers.ts';
import type { GoalDoc } from '../../../shared/types.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureRepositoryReady();
    const goals = await repository.listGoals();
    return NextResponse.json(goals);
  } catch (err) {
    return apiError(err, 'Failed to list goals', 500);
  }
}

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const body = await readSanitizedJson<Partial<GoalDoc>>(request);
    if (!body?.name || typeof body.name !== 'string') {
      return NextResponse.json({ error: 'Goal name is required' }, { status: 400 });
    }
    const created = await repository.createGoal(body);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return apiError(err, 'Failed to create goal', 400);
  }
}
