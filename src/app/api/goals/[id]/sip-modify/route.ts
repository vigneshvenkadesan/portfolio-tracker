import { NextResponse } from 'next/server';
import { repository } from '../../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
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
    const ownerId = auth.userId;
    const body = await readSanitizedJson<Record<string, unknown>>(request);

    const action =
      body.action === 'PAUSE' || body.action === 'RESUME' || body.action === 'SKIP_MONTHS'
        ? body.action
        : 'MODIFY';
    const effectiveDate =
      typeof body.effectiveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effectiveDate)
        ? body.effectiveDate
        : new Date().toISOString().slice(0, 10);
    const newMonthlySip = Number(body.newMonthlySip ?? 0);
    if (!Number.isFinite(newMonthlySip) || newMonthlySip < 0) {
      return NextResponse.json(
        { error: 'Monthly SIP must be a non-negative number' },
        { status: 400 }
      );
    }

    const result = await repository.modifyGoalSip(id, ownerId, {
      action,
      newMonthlySip,
      effectiveDate,
      applyForwardYears: body.applyForwardYears !== false,
      sipDayOfMonth:
        body.sipDayOfMonth !== undefined
          ? Math.max(1, Math.min(28, Math.round(Number(body.sipDayOfMonth) || 5)))
          : undefined,
      pausedUntil:
        typeof body.pausedUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.pausedUntil)
          ? body.pausedUntil
          : null,
      skippedMonths: Array.isArray(body.skippedMonths)
        ? body.skippedMonths.filter(
            (m: unknown): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m)
          )
        : undefined,
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 240) : '',
      strategyChosen:
        body.strategyChosen === 'MAINTAIN_DATE' ||
        body.strategyChosen === 'EXTEND_DATE' ||
        body.strategyChosen === 'ADJUST_TARGET'
          ? body.strategyChosen
          : 'CUSTOM',
      customTargetYear:
        body.customTargetYear !== undefined ? Number(body.customTargetYear) : undefined,
      customBaseTargetNeed:
        body.customBaseTargetNeed !== undefined ? Number(body.customBaseTargetNeed) : undefined,
    });

    if (!result) {
      return NextResponse.json({ error: 'Goal not found' }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to modify goal SIP';
    return apiError(err, 'Failed to modify goal SIP', msg.startsWith('Forbidden') ? 403 : 400);
  }
}
