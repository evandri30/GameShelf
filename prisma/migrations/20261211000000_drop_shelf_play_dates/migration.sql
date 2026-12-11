-- Stats now follow the purchase date; the start / finish dates are gone for good.

-- DropIndex
DROP INDEX "Shelf_userId_completedAt_idx";

-- AlterTable
ALTER TABLE "Shelf" DROP COLUMN "completedAt",
DROP COLUMN "startedAt";

-- CreateIndex
CREATE INDEX "Shelf_userId_purchasedAt_idx" ON "Shelf"("userId", "purchasedAt");
