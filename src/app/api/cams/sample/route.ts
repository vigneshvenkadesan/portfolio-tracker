import { NextResponse } from 'next/server';
import { SAMPLE_CAMS_STATEMENT_TEXT } from '../../../../server/services/camsExtractor.ts';
import { guardApiRoute } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await guardApiRoute(request);
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ sampleText: SAMPLE_CAMS_STATEMENT_TEXT });
}
