ALTER TABLE wallets
 ADD COLUMN "rechargeCycle" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "rechargeBasePaise" BIGINT NOT NULL DEFAULT 0,
 ADD COLUMN "rechargeUsedPaise" BIGINT NOT NULL DEFAULT 0;
-- Establish the current funded balance without inventing historical alerts.
UPDATE wallets SET "rechargeBasePaise" = GREATEST("balancePaise", 0), "rechargeCycle" = 1 WHERE "userId" IS NOT NULL;
CREATE TABLE wallet_notifications (
 id UUID PRIMARY KEY, "walletId" UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
 "eventKey" TEXT NOT NULL UNIQUE, kind VARCHAR(40) NOT NULL,
 title TEXT NOT NULL, message TEXT NOT NULL,
 "readAt" TIMESTAMPTZ(3), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX wallet_notifications_wallet_created ON wallet_notifications("walletId", "createdAt");
CREATE TABLE push_devices (
 id UUID PRIMARY KEY, "sessionId" UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
 "tokenHash" VARCHAR(64) UNIQUE NOT NULL, "tokenEncrypted" TEXT NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE push_deliveries (
 id UUID PRIMARY KEY, "notificationId" UUID NOT NULL REFERENCES wallet_notifications(id) ON DELETE CASCADE,
 "deviceId" UUID NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
 attempts INTEGER NOT NULL DEFAULT 0, "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 status VARCHAR(20) NOT NULL DEFAULT 'PENDING', "ticketId" TEXT,
 UNIQUE ("notificationId", "deviceId")
);
CREATE INDEX push_deliveries_pending ON push_deliveries(status, "nextAttemptAt");
