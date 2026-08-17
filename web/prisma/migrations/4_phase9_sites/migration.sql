-- AlterTable
ALTER TABLE "AppConfig" ADD COLUMN     "sitePolicyVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "EnabledSite" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "verifiedAt" TIMESTAMP(3),
    "verifiedEngine" INTEGER NOT NULL DEFAULT 0,
    "disabledAt" TIMESTAMP(3),
    "feedbackDayKey" TEXT,
    "feedbackDayCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EnabledSite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteAdapterConfig" (
    "host" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'user-verified',
    "overrides" TEXT NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "verifiedUserCount" INTEGER NOT NULL DEFAULT 0,
    "promotedAt" TIMESTAMP(3),
    "promotedByEmail" TEXT,
    "disabledReason" TEXT,
    "disabledByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteAdapterConfig_pkey" PRIMARY KEY ("host")
);

-- CreateTable
CREATE TABLE "AdapterFeedback" (
    "id" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "reporterUserId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'missed',
    "skeleton" TEXT NOT NULL,
    "skeletonHash" TEXT NOT NULL,
    "sanitiserFlags" TEXT NOT NULL DEFAULT '',
    "quarantined" BOOLEAN NOT NULL DEFAULT false,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'open',
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdapterFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EnabledSite_userId_status_idx" ON "EnabledSite"("userId", "status");

-- CreateIndex
CREATE INDEX "EnabledSite_host_idx" ON "EnabledSite"("host");

-- CreateIndex
CREATE UNIQUE INDEX "EnabledSite_userId_host_key" ON "EnabledSite"("userId", "host");

-- CreateIndex
CREATE INDEX "SiteAdapterConfig_status_updatedAt_idx" ON "SiteAdapterConfig"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "AdapterFeedback_status_lastSeenAt_idx" ON "AdapterFeedback"("status", "lastSeenAt");

-- CreateIndex
CREATE INDEX "AdapterFeedback_host_status_idx" ON "AdapterFeedback"("host", "status");

-- CreateIndex
CREATE INDEX "AdapterFeedback_lastSeenAt_idx" ON "AdapterFeedback"("lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "AdapterFeedback_host_skeletonHash_key" ON "AdapterFeedback"("host", "skeletonHash");

-- AddForeignKey
ALTER TABLE "EnabledSite" ADD CONSTRAINT "EnabledSite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdapterFeedback" ADD CONSTRAINT "AdapterFeedback_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

