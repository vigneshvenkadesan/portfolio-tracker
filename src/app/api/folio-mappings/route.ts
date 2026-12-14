import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  readSanitizedJson,
} from '../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureRepositoryReady();
    const rows = await repository.listFolioMappings();
    return NextResponse.json(rows);
  } catch (err) {
    return apiError(err, 'Failed to list folio mappings', 500);
  }
}

export async function PUT(request: Request) {
  try {
    await ensureRepositoryReady();
    const body = await readSanitizedJson<Record<string, unknown>>(request);
    if (!body?.folioNumber || !body?.schemeName || !body?.defaultGoalId) {
      return NextResponse.json(
        { error: 'folioNumber, schemeName, and defaultGoalId are required' },
        { status: 400 }
      );
    }
    const saved = await repository.upsertFolioMapping({
      folioNumber: String(body.folioNumber),
      isin: String(body.isin || ''),
      schemeName: String(body.schemeName),
      defaultGoalId: String(body.defaultGoalId),
      accountHolder: String(body.accountHolder || 'Primary'),
    });
    return NextResponse.json(saved);
  } catch (err) {
    return apiError(err, 'Failed to save folio mapping', 400);
  }
}
