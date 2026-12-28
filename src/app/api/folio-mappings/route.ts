import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
} from '../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const rows = await repository.listFolioMappings(auth.userId);
    return NextResponse.json(rows);
  } catch (err) {
    return apiError(err, 'Failed to list folio mappings', 500);
  }
}

export async function PUT(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const body = await readSanitizedJson<Record<string, unknown>>(request);
    if (!body?.folioNumber || !body?.schemeName || !body?.defaultGoalId) {
      return NextResponse.json(
        { error: 'folioNumber, schemeName, and defaultGoalId are required' },
        { status: 400 }
      );
    }
    const saved = await repository.upsertFolioMapping(
      {
        folioNumber: String(body.folioNumber),
        isin: String(body.isin || ''),
        schemeName: String(body.schemeName),
        defaultGoalId: String(body.defaultGoalId),
        accountHolder: String(body.accountHolder || 'Primary'),
      },
      auth.userId
    );
    return NextResponse.json(saved);
  } catch (err) {
    return apiError(err, 'Failed to save folio mapping', 400);
  }
}
