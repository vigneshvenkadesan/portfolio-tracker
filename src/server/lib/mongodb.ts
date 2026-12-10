import mongoose from 'mongoose';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
  failed: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __glidepathMongoose: MongooseCache | undefined;
}

const cached: MongooseCache = globalThis.__glidepathMongoose ?? {
  conn: null,
  promise: null,
  failed: false,
};
globalThis.__glidepathMongoose = cached;

/**
 * Connects to MongoDB via Mongoose with global connection caching.
 * Returns null if MONGODB_URI is not configured or unreachable so the server
 * can transparently operate with its persistent local JSON data store.
 */
export async function connectMongoDB(): Promise<typeof mongoose | null> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    return null;
  }

  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (cached.failed) {
    return null;
  }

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
