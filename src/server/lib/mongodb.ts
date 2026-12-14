import dns from 'node:dns';
import mongoose from 'mongoose';
import { loadServerEnv } from './loadEnv.ts';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
  failedAt: number | null;
  lastUri: string | null;
}

declare global {
  // eslint-disable-next-line no-var
  var __glidepathMongoose: MongooseCache | undefined;
}

const cached: MongooseCache = globalThis.__glidepathMongoose ?? {
  conn: null,
  promise: null,
  failedAt: null,
  lastUri: null,
};
globalThis.__glidepathMongoose = cached;

const RETRY_BACKOFF_MS = 5_000;

async function connectOnce(uri: string): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 3) {
    await mongoose.disconnect().catch(() => {});
  }
  return mongoose.connect(uri, {
    bufferCommands: false,
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 45000,
    maxPoolSize: 5,
  });
}

/**
 * Connects to MongoDB via Mongoose with global connection caching and freeze/thaw recovery.
 * Reads MONGODB_URI from server environment (prioritizing .env.local locally).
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
    cached.failedAt = null;
  }

  if (mongoose.connection.readyState === 1) {
    cached.conn = mongoose;
    cached.failedAt = null;
    return mongoose;
  }

  if (cached.failedAt !== null && Date.now() - cached.failedAt < RETRY_BACKOFF_MS) {
    return null;
  }

  cached.lastUri = uri;

  if (!cached.promise) {
    cached.conn = null;
    cached.promise = (async () => {
      try {
        const m = await connectOnce(uri);
        cached.failedAt = null;
        return m;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // On local Windows environments where the local resolver refuses SRV queries,
        // retry once with public DNS resolvers so local dev still persists to Atlas.
        if (!process.env.VERCEL && /querySrv\s+(ECONNREFUSED|ETIMEOUT|ESERVFAIL)/i.test(message)) {
          dns.setServers(['8.8.8.8', '1.1.1.1']);
          const m = await connectOnce(uri);
          cached.failedAt = null;
          return m;
        }
        throw err;
      }
    })().finally(() => {
      // Clear in-flight promise once settled so thawed Lambdas reconnect if the socket drops later.
      cached.promise = null;
    });
  }

  try {
    cached.conn = await cached.promise;
    const readyState = cached.conn?.connection?.readyState;
    if (readyState !== 1) {
      cached.conn = null;
      cached.failedAt = Date.now();
      return null;
    }
    return cached.conn;
  } catch (err) {
    console.warn(
      '[GlidePath] MongoDB connection unavailable:',
      err instanceof Error ? err.message : String(err)
    );
    cached.conn = null;
    cached.failedAt = Date.now();
    return null;
  }
}

export function isMongoConnected(): boolean {
  return Boolean(cached.conn && mongoose.connection.readyState === 1);
}
