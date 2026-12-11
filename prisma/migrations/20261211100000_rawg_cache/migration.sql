-- CreateTable
CREATE TABLE "RawgCache" (
    "key" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RawgCache_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "RawgCache_fetchedAt_idx" ON "RawgCache"("fetchedAt");
