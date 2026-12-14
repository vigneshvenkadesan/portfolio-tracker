import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const ok = await repository.deleteFolioMapping(id);
    return NextResponse.json({ deleted: ok });
  } catch (err) {
    return apiError(err, 'Failed to delete folio mapping', 500);
  }
}
