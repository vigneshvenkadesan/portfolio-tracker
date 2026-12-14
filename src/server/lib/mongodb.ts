import mongoose from 'mongoose';
import { loadServerEnv } from './loadEnv.ts';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
  failed: boolean;
  lastUri: string | null;
}

declare global {
  // eslint-disable-next-line no-var
  var __glidepathMongoose: MongooseCache | undefined;
}

const cached: MongooseCache = globalThis.__glidepathMongoose ?? {
  conn: null,
  promise: null,
  failed: false,
  lastUri: null,
};
globalThis.__glidepathMongoose = cached;

/**
 * Connects to MongoDB via Mongoose with global connection caching.
 * Reads MONGODB_URI from server environment (prioritizing .env.local).
 * Returns null if MONGODB_URI is not configured or unreachable so the server
 * can transparently operate with its persistent local JSON data store.
 */
export async function connectMongoDB(): Promise<typeof mongoose | null> {
  loadServerEnv(!process.env.MONGODB_URI);

  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    return null;
  }

  if (cached.lastUri && cached.lastUri !== uri) {
    cached.conn = null;
    cached.promise = null;
    cached.failed = false;
  }

  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (cached.failed) {
    return null;
  }

  cached.lastUri = uri;

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(uri, {
        bufferCommands: false,
        serverSelectionTimeoutMS: 5000,
      })
      .then((m) => m);
  }

  try {
    cached.conn = await cached.promise;
    return cached.conn;
  } catch (err) {
    console.warn(
      '[GlidePath] MongoDB connection unavailable; falling back to local JSON store.',
      err instanceof Error ? err.message : String(err)
    );
    cached.promise = null;
    cached.failed = true;
    return null;
  }
}

export function isMongoConnected(): boolean {
  return Boolean(cached.conn && mongoose.connection.readyState === 1);
}
