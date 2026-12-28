import { NextResponse } from 'next/server';
import { repository } from '../../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
} from '../../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const { id } = await context.params;
    const result = await repository.skipNextSipInstallment(id, auth.userId);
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
