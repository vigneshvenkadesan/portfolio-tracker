import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { repository } from './src/server/db/repository.ts';
import apiRouter from './src/server/routes/api.ts';

async function startServer(): Promise<void> {
  const mode = await repository.init();
  console.log(`[GlidePath] Data layer ready (${mode === 'mongodb' ? 'MongoDB' : 'Local JSON Store'})`);

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));

  app.use('/api', apiRouter);

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (isProd && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`[GlidePath] Listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('[GlidePath] Fatal startup error:', err);
  process.exit(1);
});
