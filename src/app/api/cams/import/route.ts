import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
} from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

type ImportPayload = Parameters<typeof repository.bulkImportCamsRows>[0];

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const body = await readSanitizedJson<Record<string, unknown>>(request);
    const rows = Array.isArray(body?.rows) ? (body.rows as ImportPayload['rows']) : [];
    const portfolios = Array.isArray(body?.portfolios)
      ? (body.portfolios as ImportPayload['portfolios'])
      : [];
    const rememberMappings = Boolean(body?.rememberMappings);

    if (rows.length === 0) {
      return NextResponse.json(
        { error: 'No approved rows selected for import.' },
        { status: 400 }
      );
    }

    const missingGoal = rows.some(
      (r) => !r?.goalId || typeof r.goalId !== 'string' || !r.goalId.trim()
    );
    if (missingGoal) {
      return NextResponse.json(
        {
          error:
            'Every selected portfolio and transaction must be tagged to a Goal before importing.',
        },
        { status: 400 }
      );
    }

    const result = await repository.bulkImportCamsRows(
      {
        rows,
        portfolios,
        rememberMappings,
      },
      auth.userId
    );
    return NextResponse.json(result);
  } catch (err) {
    return apiError(err, 'Transactional bulk import failed', 500);
  }
}
