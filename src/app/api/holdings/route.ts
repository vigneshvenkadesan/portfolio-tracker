import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
} from '../../../server/lib/apiHelpers.ts';
import type { HoldingDoc } from '../../../shared/types.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const rows = await repository.listHoldings(auth.userId);
    return NextResponse.json(rows);
  } catch (err) {
    return apiError(err, 'Failed to list holdings', 500);
  }
}

export async function PUT(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const body = await readSanitizedJson<Partial<HoldingDoc>>(request);
    if (!body?.goalId || !body?.schemeName || !body?.folioNumber) {
      return NextResponse.json(
        { error: 'goalId, schemeName, and folioNumber are required' },
        { status: 400 }
      );
    }
    const updated = await repository.upsertHoldingValuation(body, auth.userId);
    return NextResponse.json(updated);
  } catch (err) {
    return apiError(err, 'Failed to update holding valuation', 400);
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const body = await readSanitizedJson<{
      goalId?: string;
      schemeName?: string;
      folioNumber?: string;
    }>(request);
    if (!body?.goalId || !body?.schemeName || !body?.folioNumber) {
      return NextResponse.json(
        { error: 'goalId, schemeName, and folioNumber are required' },
        { status: 400 }
      );
    }
    const result = await repository.deleteGoalHolding({
      ownerId: auth.userId,
      goalId: String(body.goalId),
      schemeName: String(body.schemeName),
      folioNumber: String(body.folioNumber),
    });
    return NextResponse.json(result);
  } catch (err) {
    return apiError(err, 'Failed to delete holding', 400);
  }
}
