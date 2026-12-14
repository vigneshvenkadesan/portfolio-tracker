import { repository } from '../../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady } from '../../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureRepositoryReady();
    const backup = await repository.exportAllCollections();
    const dateStamp = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(backup, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="glidepath-backup-${dateStamp}.json"`,
      },
    });
  } catch (err) {
    return apiError(err, 'Export failed', 500);
  }
}
