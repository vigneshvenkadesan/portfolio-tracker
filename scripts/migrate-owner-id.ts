/**
 * Safe, idempotent migration script to assign legacy financial records
 * (missing ownerId or ownerId === 'primary-owner') to an existing admin account.
 *
 * Usage:
 *   npx tsx scripts/migrate-owner-id.ts <admin-email>
 */
import 'dotenv/config';
import { connectMongoDB } from '../src/server/lib/mongodb.ts';
import { migrateLegacyRecordsToUser } from '../src/server/auth/authService.ts';
import { UserModel } from '../src/server/models/schemas.ts';

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    console.error('Usage: npx tsx scripts/migrate-owner-id.ts <admin-email>');
    process.exit(1);
  }

  const connected = await connectMongoDB();
  if (!connected) {
    console.error('Could not connect to MongoDB. Check MONGODB_URI.');
    process.exit(1);
  }

  const admin = await UserModel.findOne({ email }).lean();
  if (!admin) {
    console.error(`No user found with email: ${email}. Register or sign in first.`);
    process.exit(1);
  }

  const adminId = String(admin._id);
  const counts = await migrateLegacyRecordsToUser(adminId);
  console.log(`Migration complete for ${email} (${adminId}):`, counts);
  process.exit(0);
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
