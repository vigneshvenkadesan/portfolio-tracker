import { NextResponse } from 'next/server';
import { apiError, guardApiRoute } from '../../../../../../server/lib/apiHelpers.ts';
import { fetchMfSchemeLatest } from '../../../../../../server/services/mfApiService.ts';
import { parseMfApiDateToIso } from '../../../../../../shared/mfAnalytics.ts';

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

    const latestRes = await fetchMfSchemeLatest(schemeCode);
    const entry = latestRes.data[0];
    return NextResponse.json({
      meta: latestRes.meta,
      latestNav: entry ? Number(entry.nav) : null,
      latestNavDate: entry ? parseMfApiDateToIso(entry.date) : null,
      fetchedAt: new Date().toISOString(),
    });
  } catch (err) {
    return apiError(err, 'Failed to fetch latest NAV from MFAPI', 502);
  }
}
