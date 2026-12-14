import { NextResponse } from 'next/server';
import { repository } from '../../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  resolveOwnerId,
} from '../../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(_request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const { id } = await context.params;
    const ownerId = resolveOwnerId();
    const result = await repository.skipNextSipInstallment(id, ownerId);
    if (!result) {
      return NextResponse.json(
        { error: 'Active SIP schedule or upcoming installment not found' },
        { status: 404 }
      );
    }
    return NextResponse.json(result);
  } catch (err) {
    return apiError(err, 'Failed to skip next installment', 400);
  }
}
