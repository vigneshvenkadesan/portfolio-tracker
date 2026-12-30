import { NextResponse } from 'next/server';
import { apiError, guardApiRoute } from '../../../../../server/lib/apiHelpers.ts';
import { fetchMfSchemeHistory } from '../../../../../server/services/mfApiService.ts';
import { buildMfFundAnalytics } from '../../../../../shared/mfAnalytics.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;

    const { code } = await context.params;
    const schemeCode = Number(code);
    if (!Number.isInteger(schemeCode) || schemeCode <= 0) {
      return NextResponse.json({ error: 'Invalid MFAPI scheme code' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const rfParam = searchParams.get('riskFreeRate');
    const riskFreeRatePercent =
      rfParam !== null && rfParam.trim() !== '' && Number.isFinite(Number(rfParam))
        ? Number(rfParam)
        : null;

    const benchParam = searchParams.get('benchmarkCode');
    const benchmarkCode =
      benchParam !== null && benchParam.trim() !== '' && Number.isInteger(Number(benchParam))
        ? Number(benchParam)
        : null;

    const [schemeRes, benchmarkRes] = await Promise.all([
      fetchMfSchemeHistory(schemeCode),
      benchmarkCode && benchmarkCode > 0
        ? fetchMfSchemeHistory(benchmarkCode).catch(() => null)
        : Promise.resolve(null),
    ]);

    const analytics = buildMfFundAnalytics(schemeRes, {
      riskFreeRatePercent,
      benchmarkResponse: benchmarkRes,
    });

    return NextResponse.json(analytics);
  } catch (err) {
    return apiError(err, 'Failed to fetch MFAPI analytics for scheme', 502);
  }
}
