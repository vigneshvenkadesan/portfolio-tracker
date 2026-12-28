import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
} from '../../../server/lib/apiHelpers.ts';
import type { FundType } from '../../../shared/types.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const goalId = new URL(request.url).searchParams.get('goalId') ?? undefined;
    const rows = await repository.listRedemptions(goalId, auth.userId);
    return NextResponse.json(rows);
  } catch (err) {
    return apiError(err, 'Failed to list redemptions', 500);
  }
}

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const body = await readSanitizedJson<Record<string, unknown>>(request);
    if (!body?.goalId || !body?.schemeName || !body?.date) {
      return NextResponse.json(
        { error: 'goalId, schemeName, and date are required' },
        { status: 400 }
      );
    }

    const created = await repository.createRedemption(
      {
        date: String(body.date),
        goalId: String(body.goalId),
        fundHouse: String(body.fundHouse || 'Unknown AMC'),
        fundType: (body.fundType as FundType) || 'EQUITY',
        category: String(body.category || 'General'),
        schemeName: String(body.schemeName),
        folioNumber: String(body.folioNumber || 'MANUAL'),
        isin: String(body.isin || ''),
        transactionType: body.transactionType === 'SWITCH_OUT' ? 'SWITCH_OUT' : 'REDEMPTION',
        amount: Number(body.amount || 0),
        units: Number(body.units || 0),
        nav: Number(body.nav || 0),
        realizedGains: Number(body.realizedGains || 0),
        reason: String(body.reason || ''),
        source: body.source === 'CAMS_AI' ? 'CAMS_AI' : 'MANUAL',
      },
      auth.userId
    );
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return apiError(err, 'Failed to create redemption', 400);
  }
}
