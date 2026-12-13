-- Prisma generates family IDs after existing sessions have been backfilled.
ALTER TABLE "refresh_sessions" ALTER COLUMN "familyId" DROP DEFAULT;
