import { NextResponse } from 'next/server';
import {
  apiError,
  guardApiRoute,
  readSanitizedJson,
} from '../../../../server/lib/apiHelpers.ts';
import { strictMatchPortfolioScheme } from '../../../../server/services/mfApiService.ts';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;

    const body = await readSanitizedJson<{ schemeName?: string; isin?: string }>(request);
    if (!body?.schemeName || !String(body.schemeName).trim()) {
      return NextResponse.json({ error: 'schemeName is required' }, { status: 400 });
    }

    const match = await strictMatchPortfolioScheme({
      schemeName: String(body.schemeName).trim(),
      isin: body.isin ? String(body.isin).trim() : undefined,
    });
    return NextResponse.json(match);
  } catch (err) {
    return apiError(err, 'Failed to match portfolio scheme with MFAPI', 502);
  }
}
