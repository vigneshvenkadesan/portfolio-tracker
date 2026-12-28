import { NextResponse } from 'next/server';
import { repository } from '../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
  readSanitizedJson,
} from '../../../server/lib/apiHelpers.ts';
import type { UserSettingsDoc } from '../../../shared/types.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const settings = await repository.getSettings(auth.userId);
    return NextResponse.json({
      ...settings,
      storageMode: repository.storageMode(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  } catch (err) {
    return apiError(err, 'Failed to load settings', 500);
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const body = await readSanitizedJson<Partial<UserSettingsDoc>>(request);
    const updated = await repository.updateSettings(body, auth.userId);
    return NextResponse.json({
      ...updated,
      storageMode: repository.storageMode(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  } catch (err) {
    return apiError(err, 'Failed to update settings', 400);
  }
}
