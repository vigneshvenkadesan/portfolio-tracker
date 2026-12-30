import { NextResponse } from 'next/server';
import { apiError, guardApiRoute } from '../../../../server/lib/apiHelpers.ts';
import { searchMfSchemes } from '../../../../server/services/mfApiService.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') ?? '').trim();
    if (q.length < 2) {
      return NextResponse.json({ results: [], query: q });
    }

    const results = await searchMfSchemes(q);
    return NextResponse.json({ results: results.slice(0, 25), query: q });
  } catch (err) {
    return apiError(err, 'MFAPI scheme search failed', 502);
  }
}
