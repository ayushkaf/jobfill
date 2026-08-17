-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "emailVerifiedAt" TIMESTAMP(3),
    "role" TEXT NOT NULL DEFAULT 'user',
    "disabledAt" TIMESTAMP(3),
    "sessionEpoch" INTEGER NOT NULL DEFAULT 1,
    "disabledReason" TEXT,
    "disabledByUserId" TEXT,
    "announcementSeenVersion" INTEGER NOT NULL DEFAULT 0,
    "lastSeenAt" TIMESTAMP(3),
    "anthropicKeySetAt" TIMESTAMP(3),
    "statsEligible" BOOLEAN NOT NULL DEFAULT false,
    "anthropicKeyEnc" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtpCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "challengeId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtpCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Profile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "firstName" TEXT,
    "lastName" TEXT,
    "phone" TEXT,
    "suburb" TEXT,
    "postcode" TEXT,
    "workRights" TEXT,
    "noticePeriod" TEXT,
    "expectedSalary" TEXT,
    "currentRole" TEXT,
    "skills" TEXT,
    "aiNotes" TEXT,
    "writingSample" TEXT,
    "writingSampleChars" INTEGER NOT NULL DEFAULT 0,
    "writingSampleSetAt" TIMESTAMP(3),
    "aiContextVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionCache" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "questionHash" TEXT NOT NULL,
    "optionsHash" TEXT NOT NULL,
    "questionText" TEXT NOT NULL,
    "answer" TEXT,
    "confidence" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "sensitivity" TEXT NOT NULL DEFAULT 'standard',
    "contextVersion" INTEGER NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DecisionCache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "fileMissingAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnswerRule" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "keywords" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "timesUsed" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnswerRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationLog" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "jobTitle" TEXT,
    "jobUrl" TEXT,
    "filledCount" INTEGER NOT NULL DEFAULT 0,
    "reviewCount" INTEGER NOT NULL DEFAULT 0,
    "layer1Count" INTEGER NOT NULL DEFAULT 0,
    "layer2Count" INTEGER NOT NULL DEFAULT 0,
    "layer3Count" INTEGER NOT NULL DEFAULT 0,
    "cacheHits" INTEGER NOT NULL DEFAULT 0,
    "cacheMisses" INTEGER NOT NULL DEFAULT 0,
    "decideCalls" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheCreationTokens" INTEGER NOT NULL DEFAULT 0,
    "estimatedCostMicros" INTEGER NOT NULL DEFAULT 0,
    "userId" TEXT,
    "siteDomain" TEXT,
    "dayKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppConfig" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "aiEnabled" BOOLEAN NOT NULL DEFAULT true,
    "registrationOpen" BOOLEAN NOT NULL DEFAULT true,
    "maintenanceBanner" TEXT,
    "announcementBody" TEXT,
    "announcementVersion" INTEGER NOT NULL DEFAULT 0,
    "flagsVersion" INTEGER NOT NULL DEFAULT 0,
    "roleMutex" INTEGER NOT NULL DEFAULT 0,
    "dayKeyTz" TEXT NOT NULL DEFAULT 'UTC',
    "lastSweepAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorEmail" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "targetLabel" TEXT,
    "supportGrantId" TEXT,
    "metadata" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "seal" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportGrant" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "subjectUserId" TEXT NOT NULL,
    "subjectEmail" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "reference" TEXT,
    "privateNote" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "closedBy" TEXT,
    "readCount" INTEGER NOT NULL DEFAULT 0,
    "notifiedAt" TIMESTAMP(3),
    "notifyFailedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsageDaily" (
    "id" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "cacheHitQuestions" INTEGER NOT NULL DEFAULT 0,
    "cacheMissQuestions" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheCreationTokens" INTEGER NOT NULL DEFAULT 0,
    "estimatedCostMicros" INTEGER NOT NULL DEFAULT 0,
    "parseRetries" INTEGER NOT NULL DEFAULT 0,
    "parseFailures" INTEGER NOT NULL DEFAULT 0,
    "degradedDecisions" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiUsageDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestionStat" (
    "id" TEXT NOT NULL,
    "questionHash" TEXT NOT NULL,
    "text" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'other',
    "occurrences" INTEGER NOT NULL DEFAULT 0,
    "layer2Count" INTEGER NOT NULL DEFAULT 0,
    "layer3Count" INTEGER NOT NULL DEFAULT 0,
    "distinctUsers" INTEGER NOT NULL DEFAULT 0,
    "quarantined" BOOLEAN NOT NULL DEFAULT false,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuestionStat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestionSeen" (
    "questionHash" TEXT NOT NULL,
    "userToken" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuestionSeen_pkey" PRIMARY KEY ("questionHash","userToken")
);

-- CreateTable
CREATE TABLE "ErrorEvent" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "siteDomain" TEXT NOT NULL DEFAULT 'other',
    "userId" TEXT,
    "userKey" TEXT NOT NULL,
    "extBuild" INTEGER,
    "count" INTEGER NOT NULL DEFAULT 1,
    "dayKey" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ErrorEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailThrottle" (
    "id" TEXT NOT NULL,
    "emailHash" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MailThrottle_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");

-- CreateIndex
CREATE INDEX "User_role_disabledAt_idx" ON "User"("role", "disabledAt");

-- CreateIndex
CREATE INDEX "User_lastSeenAt_idx" ON "User"("lastSeenAt");

-- CreateIndex
CREATE INDEX "User_statsEligible_idx" ON "User"("statsEligible");

-- CreateIndex
CREATE INDEX "OtpCode_userId_purpose_createdAt_idx" ON "OtpCode"("userId", "purpose", "createdAt");

-- CreateIndex
CREATE INDEX "OtpCode_challengeId_idx" ON "OtpCode"("challengeId");

-- CreateIndex
CREATE INDEX "OtpCode_expiresAt_idx" ON "OtpCode"("expiresAt");

-- CreateIndex
CREATE INDEX "Profile_userId_isActive_idx" ON "Profile"("userId", "isActive");

-- CreateIndex
CREATE INDEX "DecisionCache_profileId_contextVersion_idx" ON "DecisionCache"("profileId", "contextVersion");

-- CreateIndex
CREATE INDEX "DecisionCache_expiresAt_idx" ON "DecisionCache"("expiresAt");

-- CreateIndex
CREATE INDEX "DecisionCache_createdAt_idx" ON "DecisionCache"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionCache_profileId_questionHash_optionsHash_key" ON "DecisionCache"("profileId", "questionHash", "optionsHash");

-- CreateIndex
CREATE INDEX "Document_profileId_kind_idx" ON "Document"("profileId", "kind");

-- CreateIndex
CREATE INDEX "AnswerRule_profileId_idx" ON "AnswerRule"("profileId");

-- CreateIndex
CREATE INDEX "ApplicationLog_profileId_createdAt_idx" ON "ApplicationLog"("profileId", "createdAt");

-- CreateIndex
CREATE INDEX "ApplicationLog_userId_dayKey_idx" ON "ApplicationLog"("userId", "dayKey");

-- CreateIndex
CREATE INDEX "ApplicationLog_dayKey_idx" ON "ApplicationLog"("dayKey");

-- CreateIndex
CREATE INDEX "ApplicationLog_siteDomain_dayKey_idx" ON "ApplicationLog"("siteDomain", "dayKey");

-- CreateIndex
CREATE UNIQUE INDEX "ApiToken_tokenHash_key" ON "ApiToken"("tokenHash");

-- CreateIndex
CREATE INDEX "ApiToken_userId_idx" ON "ApiToken"("userId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_actorUserId_createdAt_idx" ON "AuditLog"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_targetType_targetId_createdAt_idx" ON "AuditLog"("targetType", "targetId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "SupportGrant_subjectUserId_createdAt_idx" ON "SupportGrant"("subjectUserId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportGrant_adminUserId_createdAt_idx" ON "SupportGrant"("adminUserId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportGrant_expiresAt_idx" ON "SupportGrant"("expiresAt");

-- CreateIndex
CREATE INDEX "AiUsageDaily_dayKey_idx" ON "AiUsageDaily"("dayKey");

-- CreateIndex
CREATE UNIQUE INDEX "AiUsageDaily_dayKey_userId_key" ON "AiUsageDaily"("dayKey", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "QuestionStat_questionHash_key" ON "QuestionStat"("questionHash");

-- CreateIndex
CREATE INDEX "QuestionStat_quarantined_distinctUsers_occurrences_idx" ON "QuestionStat"("quarantined", "distinctUsers", "occurrences");

-- CreateIndex
CREATE INDEX "QuestionStat_lastSeenAt_idx" ON "QuestionStat"("lastSeenAt");

-- CreateIndex
CREATE INDEX "QuestionSeen_firstSeenAt_idx" ON "QuestionSeen"("firstSeenAt");

-- CreateIndex
CREATE INDEX "ErrorEvent_dayKey_kind_idx" ON "ErrorEvent"("dayKey", "kind");

-- CreateIndex
CREATE INDEX "ErrorEvent_lastSeenAt_idx" ON "ErrorEvent"("lastSeenAt");

-- CreateIndex
CREATE INDEX "ErrorEvent_siteDomain_dayKey_idx" ON "ErrorEvent"("siteDomain", "dayKey");

-- CreateIndex
CREATE UNIQUE INDEX "ErrorEvent_dayKey_userKey_kind_code_siteDomain_key" ON "ErrorEvent"("dayKey", "userKey", "kind", "code", "siteDomain");

-- CreateIndex
CREATE INDEX "MailThrottle_emailHash_kind_createdAt_idx" ON "MailThrottle"("emailHash", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "MailThrottle_createdAt_idx" ON "MailThrottle"("createdAt");

-- AddForeignKey
ALTER TABLE "OtpCode" ADD CONSTRAINT "OtpCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Profile" ADD CONSTRAINT "Profile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionCache" ADD CONSTRAINT "DecisionCache_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnswerRule" ADD CONSTRAINT "AnswerRule_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationLog" ADD CONSTRAINT "ApplicationLog_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsageDaily" ADD CONSTRAINT "AiUsageDaily_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErrorEvent" ADD CONSTRAINT "ErrorEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

