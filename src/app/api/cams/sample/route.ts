import { NextResponse } from 'next/server';
import { SAMPLE_CAMS_STATEMENT_TEXT } from '../../../../server/services/camsExtractor.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ sampleText: SAMPLE_CAMS_STATEMENT_TEXT });
}
