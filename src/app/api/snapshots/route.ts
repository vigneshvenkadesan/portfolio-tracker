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
    const rows = await repository.listSnapshots(auth.userId);
    return NextResponse.json(rows);
  } catch (err) {
    return apiError(err, 'Failed to list snapshots', 500);
  }
}

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const body = await readSanitizedJson<Record<string, unknown>>(request);
    const year = Number(body?.year) || new Date().getFullYear();
    const created = await repository.createSnapshotFromCurrentPortfolio(
      {
        year,
        label: String(body?.label || `FY ${year} Annual Audit`),
        benchmarkReturnPercent: Number(body?.benchmarkReturnPercent ?? 11),
        notes: String(body?.notes || ''),
      },
      auth.userId
    );
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return apiError(err, 'Failed to capture snapshot', 400);
  }
}
