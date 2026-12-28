import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady, guardApiRoute } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const { id } = await context.params;
    const ok = await repository.deleteFolioMapping(id, auth.userId);
    return NextResponse.json({ deleted: ok });
  } catch (err) {
    return apiError(err, 'Failed to delete folio mapping', 500);
  }
}
