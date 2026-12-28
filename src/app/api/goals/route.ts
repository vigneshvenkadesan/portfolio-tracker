import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
} from '../../../server/lib/apiHelpers.ts';
import type { GoalDoc } from '../../../shared/types.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const goals = await repository.listGoals(auth.userId);
    return NextResponse.json(goals);
  } catch (err) {
    return apiError(err, 'Failed to list goals', 500);
  }
}

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const body = await readSanitizedJson<Partial<GoalDoc>>(request);
    if (!body?.name || typeof body.name !== 'string') {
      return NextResponse.json({ error: 'Goal name is required' }, { status: 400 });
    }
    const created = await repository.createGoal({ ...body, ownerId: auth.userId });
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return apiError(err, 'Failed to create goal', 400);
  }
}
