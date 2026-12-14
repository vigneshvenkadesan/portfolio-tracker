import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import next from 'next';
import { loadServerEnv } from './src/server/lib/loadEnv.ts';
import { repository } from './src/server/db/repository.ts';
import apiRouter from './src/server/routes/api.ts';

loadServerEnv();

function resolvePort(): number {
  const portFlagIndex = process.argv.indexOf('--port');
  if (portFlagIndex !== -1 && process.argv[portFlagIndex + 1]) {
    const parsed = Number(process.argv[portFlagIndex + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return Number(process.env.PORT) || 3000;
}

async function startServer(): Promise<void> {
  const port = resolvePort();
  const hasProdBuild = fs.existsSync(path.resolve(process.cwd(), 'dist', 'BUILD_ID'));
  const dev =
    process.env.NODE_ENV === 'development' ||
    (process.env.NODE_ENV !== 'production' && !hasProdBuild);

  const nextApp = next({ dev, hostname: '0.0.0.0', port });
  const handle = nextApp.getRequestHandler();

  const [storageMode] = await Promise.all([repository.init(), nextApp.prepare()]);

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', storageMode, framework: 'nextjs' });
  });

  app.use('/api', apiRouter);

  // Delegate all non-API requests (pages, App Router RSC payloads, /_next/*, public assets) to Next.js
  app.use((req, res) => {
    void handle(req, res);
  });

  console.log(
    `[GlidePath] Data layer ready (${storageMode === 'mongodb' ? 'MongoDB' : 'Local JSON Store'}) | Next.js (${dev ? 'dev' : 'prod'})`
  );

  // Run idempotent SIP schedule catch-up on startup and hourly thereafter
  const runSipCatchUp = async () => {
    try {
      const res = await repository.runDueSipSchedules(new Date().toISOString().slice(0, 10));
      if (res.generatedCount > 0 || res.completedSchedulesCount > 0) {
        console.log(
          `[GlidePath] SIP Scheduler catch-up: ${res.generatedCount} pending entry(ies) generated, ${res.completedSchedulesCount} completed`
        );
      }
    } catch (err) {
      console.error('[GlidePath] SIP Scheduler catch-up error:', err);
    }
  };
  void runSipCatchUp();
  const sipTimer = setInterval(() => {
    void runSipCatchUp();
  }, 60 * 60 * 1000);
  sipTimer.unref?.();

  app.listen(port, '0.0.0.0', () => {
    console.log(`[GlidePath] Listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('[GlidePath] Fatal startup error:', err);
  process.exit(1);
});
