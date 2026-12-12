-- Daily application goal. Additive only (previews share the prod DB).

-- CreateTable
CREATE TABLE IF NOT EXISTS "ApplicationPrefs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dailyGoal" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationPrefs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ApplicationPrefs_userId_key" ON "ApplicationPrefs"("userId");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ApplicationPrefs" ADD CONSTRAINT "ApplicationPrefs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
