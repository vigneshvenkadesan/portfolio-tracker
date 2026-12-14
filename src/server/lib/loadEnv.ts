import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

let loaded = false;

/**
 * Loads environment variables on the server in Next.js priority order:
 * 1) Existing process environment / platform secrets
 * 2) .env.local (overrides .env so local MongoDB & API secrets take precedence)
 * 3) .env (fallback defaults)
 */
export function loadServerEnv(forceReload = false): void {
  if (loaded && !forceReload) return;
  const cwd = process.cwd();

  const envPath = path.resolve(cwd, '.env');
  const envLocalPath = path.resolve(cwd, '.env.local');

  // Load .env first without overriding platform-injected secrets
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }

  // Load .env.local with override locally so latest local secrets (e.g. MONGODB_URI) take precedence
  if (!process.env.VERCEL && fs.existsSync(envLocalPath)) {
    dotenv.config({ path: envLocalPath, override: true });
  }

  loaded = true;
}
