-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('PASSENGER', 'DRIVER', 'ADMIN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'BLOCKED');

-- CreateEnum
CREATE TYPE "ClientType" AS ENUM ('WEB', 'NATIVE');

-- CreateEnum
CREATE TYPE "DriverStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DocumentKind" AS ENUM ('PROFILE_PHOTO', 'CNIC_FRONT', 'CNIC_BACK', 'DRIVING_LICENSE', 'VEHICLE_PHOTO', 'VEHICLE_REGISTRATION', 'BANK_PROOF');

-- CreateEnum
CREATE TYPE "ServiceCategory" AS ENUM ('BIKE', 'MINI', 'CAR_AC', 'CARGO', 'RENT_A_CAR');

-- CreateEnum
CREATE TYPE "RideStatus" AS ENUM ('SEARCHING', 'ACCEPTED', 'ARRIVED', 'STARTED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'WALLET');

-- CreateEnum
CREATE TYPE "WalletKind" AS ENUM ('USER', 'PLATFORM_REVENUE', 'PAYMENT_CLEARING');

-- CreateEnum
CREATE TYPE "LedgerType" AS ENUM ('TOPUP', 'COMMISSION', 'RIDE_EARNING', 'WITHDRAWAL', 'ADJUSTMENT', 'REFUND');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('CREDIT', 'DEBIT');

-- CreateEnum
CREATE TYPE "FinanceStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ProviderName" AS ENUM ('MOCK', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER');

-- CreateEnum
CREATE TYPE "PackageCategory" AS ENUM ('SCHOOL', 'OFFICE', 'UNIVERSITY');

-- CreateEnum
CREATE TYPE "PackageStatus" AS ENUM ('REQUESTED', 'ACTIVE', 'PAUSED', 'CANCELLED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "DailyTripStatus" AS ENUM ('SCHEDULED', 'PICKED', 'DROPPED', 'ABSENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('UNPAID', 'PAID', 'VOID');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "phone" VARCHAR(16) NOT NULL,
    "fullName" VARCHAR(100),
    "roles" "Role"[] DEFAULT ARRAY['PASSENGER']::"Role"[],
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "locale" VARCHAR(2) NOT NULL DEFAULT 'en',
    "phoneVerifiedAt" TIMESTAMPTZ(3),
    "profilePhotoId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_challenges" (
    "id" UUID NOT NULL,
    "phone" VARCHAR(16) NOT NULL,
    "requestedRole" "Role" NOT NULL,
    "clientType" "ClientType" NOT NULL,
    "locale" VARCHAR(2) NOT NULL,
    "codeHash" VARCHAR(64) NOT NULL,
    "eligible" BOOLEAN NOT NULL DEFAULT true,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),
    "invalidatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "clientType" "ClientType" NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "kind" "DocumentKind" NOT NULL,
    "objectKey" TEXT NOT NULL,
    "contentType" VARCHAR(100) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" VARCHAR(64),
    "uploadedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_profiles" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "DriverStatus" NOT NULL DEFAULT 'PENDING',
    "cnicEncrypted" TEXT,
    "cnicLast4" VARCHAR(4),
    "licenseEncrypted" TEXT,
    "serviceCity" VARCHAR(100),
    "serviceAreas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "submittedAt" TIMESTAMPTZ(3),
    "rejectedAt" TIMESTAMPTZ(3),
    "canReapplyAt" TIMESTAMPTZ(3),
    "rejectionReason" TEXT,
    "commissionOverrideBps" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "driver_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_documents" (
    "driverId" UUID NOT NULL,
    "documentId" UUID NOT NULL,

    CONSTRAINT "driver_documents_pkey" PRIMARY KEY ("driverId","documentId")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "category" "ServiceCategory" NOT NULL,
    "make" VARCHAR(60) NOT NULL,
    "model" VARCHAR(60) NOT NULL,
    "color" VARCHAR(40) NOT NULL,
    "plateNumber" VARCHAR(30) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_documents" (
    "vehicleId" UUID NOT NULL,
    "documentId" UUID NOT NULL,

    CONSTRAINT "vehicle_documents_pkey" PRIMARY KEY ("vehicleId","documentId")
);

-- CreateTable
CREATE TABLE "driver_verifications" (
    "id" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "reviewedById" UUID NOT NULL,
    "decision" "DriverStatus" NOT NULL,
    "reason" TEXT,
    "snapshotEncrypted" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "driver_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_presence" (
    "driverId" UUID NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "driver_presence_pkey" PRIMARY KEY ("driverId")
);

-- CreateTable
CREATE TABLE "profile_update_requests" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "fields" TEXT[],
    "oldValuesEncrypted" TEXT NOT NULL,
    "newValuesEncrypted" TEXT NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" UUID,
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profile_update_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fare_settings" (
    "category" "ServiceCategory" NOT NULL,
    "basePaise" BIGINT NOT NULL,
    "perKmPaise" BIGINT NOT NULL,
    "perMinutePaise" BIGINT NOT NULL,
    "minimumPaise" BIGINT NOT NULL,
    "initialRadiusMeters" INTEGER NOT NULL DEFAULT 3000,
    "expandedRadiusMeters" INTEGER NOT NULL DEFAULT 5000,
    "expandAfterSeconds" INTEGER NOT NULL DEFAULT 30,
    "offerTimeoutSeconds" INTEGER NOT NULL DEFAULT 45,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fare_settings_pkey" PRIMARY KEY ("category")
);

-- CreateTable
CREATE TABLE "commission_policies" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "rideRateBps" INTEGER NOT NULL DEFAULT 700,
    "packageRateBps" INTEGER NOT NULL DEFAULT 700,
    "minimumDriverBalancePaise" BIGINT NOT NULL DEFAULT 10000,
    "packageNegotiationAllowed" BOOLEAN NOT NULL DEFAULT false,
    "packageMinMonthlyPaise" BIGINT NOT NULL DEFAULT 100000,
    "packageMaxMonthlyPaise" BIGINT NOT NULL DEFAULT 10000000,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "commission_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_rate_changes" (
    "id" UUID NOT NULL,
    "scope" VARCHAR(20) NOT NULL,
    "driverId" UUID,
    "oldRateBps" INTEGER NOT NULL,
    "newRateBps" INTEGER NOT NULL,
    "adminId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_rate_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rides" (
    "id" UUID NOT NULL,
    "passengerId" UUID NOT NULL,
    "driverId" UUID,
    "category" "ServiceCategory" NOT NULL,
    "status" "RideStatus" NOT NULL DEFAULT 'SEARCHING',
    "pickupLabel" TEXT NOT NULL,
    "pickupLatitude" DOUBLE PRECISION NOT NULL,
    "pickupLongitude" DOUBLE PRECISION NOT NULL,
    "dropoffLabel" TEXT NOT NULL,
    "dropoffLatitude" DOUBLE PRECISION NOT NULL,
    "dropoffLongitude" DOUBLE PRECISION NOT NULL,
    "distanceMeters" INTEGER NOT NULL,
    "durationSeconds" INTEGER NOT NULL,
    "suggestedFarePaise" BIGINT NOT NULL,
    "offeredFarePaise" BIGINT NOT NULL,
    "acceptedFarePaise" BIGINT,
    "commissionRateBps" INTEGER,
    "commissionPaise" BIGINT,
    "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'CASH',
    "version" INTEGER NOT NULL DEFAULT 0,
    "acceptedAt" TIMESTAMPTZ(3),
    "arrivedAt" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancellationReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_offers" (
    "id" UUID NOT NULL,
    "rideId" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "farePaise" BIGINT NOT NULL,
    "distanceMeters" INTEGER NOT NULL,
    "etaSeconds" INTEGER NOT NULL,
    "status" "OfferStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ride_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ratings" (
    "id" UUID NOT NULL,
    "rideId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "score" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ratings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallets" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "systemKey" TEXT,
    "kind" "WalletKind" NOT NULL DEFAULT 'USER',
    "currency" VARCHAR(3) NOT NULL DEFAULT 'PKR',
    "balancePaise" BIGINT NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_journals" (
    "id" UUID NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_journals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_transactions" (
    "id" UUID NOT NULL,
    "walletId" UUID NOT NULL,
    "journalId" UUID NOT NULL,
    "type" "LedgerType" NOT NULL,
    "direction" "LedgerDirection" NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "balanceAfterPaise" BIGINT NOT NULL,
    "rideId" UUID,
    "reference" TEXT NOT NULL,
    "status" "FinanceStatus" NOT NULL DEFAULT 'SUCCEEDED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "top_ups" (
    "id" UUID NOT NULL,
    "walletId" UUID NOT NULL,
    "provider" "ProviderName" NOT NULL,
    "providerReference" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "status" "FinanceStatus" NOT NULL DEFAULT 'PENDING',
    "proofId" UUID,
    "reviewedById" UUID,
    "reviewNote" TEXT,
    "confirmedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "top_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "withdrawals" (
    "id" UUID NOT NULL,
    "walletId" UUID NOT NULL,
    "provider" "ProviderName" NOT NULL,
    "payoutAccountEncrypted" TEXT NOT NULL,
    "providerReference" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "status" "FinanceStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" UUID,
    "reviewNote" TEXT,
    "paidAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "withdrawals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pick_drop_packages" (
    "id" UUID NOT NULL,
    "passengerId" UUID NOT NULL,
    "driverId" UUID,
    "category" "PackageCategory" NOT NULL,
    "status" "PackageStatus" NOT NULL DEFAULT 'REQUESTED',
    "institution" TEXT NOT NULL,
    "pickup" JSONB NOT NULL,
    "destination" JSONB NOT NULL,
    "pickupTime" VARCHAR(5) NOT NULL,
    "dropoffTime" VARCHAR(5) NOT NULL,
    "daysOfWeek" INTEGER[],
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Karachi',
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "monthlyPricePaise" BIGINT NOT NULL,
    "commissionRateBps" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pick_drop_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_pauses" (
    "id" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "package_pauses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_trips" (
    "id" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "serviceDate" DATE NOT NULL,
    "status" "DailyTripStatus" NOT NULL DEFAULT 'SCHEDULED',
    "pickedAt" TIMESTAMPTZ(3),
    "droppedAt" TIMESTAMPTZ(3),
    "note" TEXT,

    CONSTRAINT "daily_trips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "commissionRateBps" INTEGER NOT NULL,
    "commissionPaise" BIGINT NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'UNPAID',
    "paymentMethod" "PaymentMethod",
    "paidAt" TIMESTAMPTZ(3),
    "paymentReference" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "action" VARCHAR(80) NOT NULL,
    "entityType" VARCHAR(80) NOT NULL,
    "entityId" TEXT,
    "metadata" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- CreateIndex
CREATE INDEX "users_status_createdAt_idx" ON "users"("status", "createdAt");

-- CreateIndex
CREATE INDEX "otp_challenges_phone_createdAt_idx" ON "otp_challenges"("phone", "createdAt");

-- CreateIndex
CREATE INDEX "otp_challenges_expiresAt_idx" ON "otp_challenges"("expiresAt");

-- CreateIndex
CREATE INDEX "auth_sessions_userId_revokedAt_idx" ON "auth_sessions"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "auth_sessions_expiresAt_idx" ON "auth_sessions"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_tokenHash_key" ON "refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "refresh_tokens_sessionId_idx" ON "refresh_tokens"("sessionId");

-- CreateIndex
CREATE INDEX "refresh_tokens_expiresAt_idx" ON "refresh_tokens"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "documents_objectKey_key" ON "documents"("objectKey");

-- CreateIndex
CREATE INDEX "documents_ownerId_kind_idx" ON "documents"("ownerId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "driver_profiles_userId_key" ON "driver_profiles"("userId");

-- CreateIndex
CREATE INDEX "driver_profiles_status_submittedAt_idx" ON "driver_profiles"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "driver_profiles_serviceCity_status_idx" ON "driver_profiles"("serviceCity", "status");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_driverId_key" ON "vehicles"("driverId");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_plateNumber_key" ON "vehicles"("plateNumber");

-- CreateIndex
CREATE INDEX "driver_verifications_driverId_createdAt_idx" ON "driver_verifications"("driverId", "createdAt");

-- CreateIndex
CREATE INDEX "driver_presence_isOnline_lastSeenAt_idx" ON "driver_presence"("isOnline", "lastSeenAt");

-- CreateIndex
CREATE INDEX "driver_presence_latitude_longitude_idx" ON "driver_presence"("latitude", "longitude");

-- CreateIndex
CREATE INDEX "profile_update_requests_status_createdAt_idx" ON "profile_update_requests"("status", "createdAt");

-- CreateIndex
CREATE INDEX "profile_update_requests_userId_createdAt_idx" ON "profile_update_requests"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "commission_rate_changes_driverId_createdAt_idx" ON "commission_rate_changes"("driverId", "createdAt");

-- CreateIndex
CREATE INDEX "commission_rate_changes_createdAt_idx" ON "commission_rate_changes"("createdAt");

-- CreateIndex
CREATE INDEX "rides_status_createdAt_idx" ON "rides"("status", "createdAt");

-- CreateIndex
CREATE INDEX "rides_passengerId_createdAt_idx" ON "rides"("passengerId", "createdAt");

-- CreateIndex
CREATE INDEX "rides_driverId_completedAt_idx" ON "rides"("driverId", "completedAt");

-- CreateIndex
CREATE INDEX "ride_offers_status_expiresAt_idx" ON "ride_offers"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "ride_offers_driverId_status_idx" ON "ride_offers"("driverId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ride_offers_rideId_driverId_key" ON "ride_offers"("rideId", "driverId");

-- CreateIndex
CREATE INDEX "ratings_recipientId_createdAt_idx" ON "ratings"("recipientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ratings_rideId_authorId_key" ON "ratings"("rideId", "authorId");

-- CreateIndex
CREATE UNIQUE INDEX "wallets_userId_key" ON "wallets"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "wallets_systemKey_key" ON "wallets"("systemKey");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_journals_idempotencyKey_key" ON "ledger_journals"("idempotencyKey");

-- CreateIndex
CREATE INDEX "wallet_transactions_walletId_createdAt_idx" ON "wallet_transactions"("walletId", "createdAt");

-- CreateIndex
CREATE INDEX "wallet_transactions_rideId_idx" ON "wallet_transactions"("rideId");

-- CreateIndex
CREATE INDEX "wallet_transactions_type_createdAt_idx" ON "wallet_transactions"("type", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "top_ups_providerReference_key" ON "top_ups"("providerReference");

-- CreateIndex
CREATE UNIQUE INDEX "top_ups_idempotencyKey_key" ON "top_ups"("idempotencyKey");

-- CreateIndex
CREATE INDEX "top_ups_walletId_createdAt_idx" ON "top_ups"("walletId", "createdAt");

-- CreateIndex
CREATE INDEX "top_ups_status_createdAt_idx" ON "top_ups"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "withdrawals_providerReference_key" ON "withdrawals"("providerReference");

-- CreateIndex
CREATE UNIQUE INDEX "withdrawals_idempotencyKey_key" ON "withdrawals"("idempotencyKey");

-- CreateIndex
CREATE INDEX "withdrawals_walletId_createdAt_idx" ON "withdrawals"("walletId", "createdAt");

-- CreateIndex
CREATE INDEX "withdrawals_status_createdAt_idx" ON "withdrawals"("status", "createdAt");

-- CreateIndex
CREATE INDEX "pick_drop_packages_status_startsOn_idx" ON "pick_drop_packages"("status", "startsOn");

-- CreateIndex
CREATE INDEX "pick_drop_packages_passengerId_status_idx" ON "pick_drop_packages"("passengerId", "status");

-- CreateIndex
CREATE INDEX "pick_drop_packages_driverId_status_idx" ON "pick_drop_packages"("driverId", "status");

-- CreateIndex
CREATE INDEX "package_pauses_packageId_startsOn_endsOn_idx" ON "package_pauses"("packageId", "startsOn", "endsOn");

-- CreateIndex
CREATE INDEX "daily_trips_serviceDate_status_idx" ON "daily_trips"("serviceDate", "status");

-- CreateIndex
CREATE UNIQUE INDEX "daily_trips_packageId_serviceDate_key" ON "daily_trips"("packageId", "serviceDate");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_paymentReference_key" ON "invoices"("paymentReference");

-- CreateIndex
CREATE INDEX "invoices_status_periodStart_idx" ON "invoices"("status", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_packageId_periodStart_key" ON "invoices"("packageId", "periodStart");

-- CreateIndex
CREATE INDEX "audit_logs_actorId_createdAt_idx" ON "audit_logs"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_createdAt_idx" ON "audit_logs"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_profilePhotoId_fkey" FOREIGN KEY ("profilePhotoId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "auth_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_profiles" ADD CONSTRAINT "driver_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_documents" ADD CONSTRAINT "driver_documents_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "driver_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_documents" ADD CONSTRAINT "driver_documents_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "driver_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_documents" ADD CONSTRAINT "vehicle_documents_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_documents" ADD CONSTRAINT "vehicle_documents_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_verifications" ADD CONSTRAINT "driver_verifications_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "driver_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_verifications" ADD CONSTRAINT "driver_verifications_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_presence" ADD CONSTRAINT "driver_presence_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "driver_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_update_requests" ADD CONSTRAINT "profile_update_requests_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_update_requests" ADD CONSTRAINT "profile_update_requests_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_rate_changes" ADD CONSTRAINT "commission_rate_changes_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "driver_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_rate_changes" ADD CONSTRAINT "commission_rate_changes_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_passengerId_fkey" FOREIGN KEY ("passengerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_offers" ADD CONSTRAINT "ride_offers_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "rides"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_offers" ADD CONSTRAINT "ride_offers_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "rides"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "ledger_journals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "rides"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "top_ups" ADD CONSTRAINT "top_ups_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "top_ups" ADD CONSTRAINT "top_ups_proofId_fkey" FOREIGN KEY ("proofId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "top_ups" ADD CONSTRAINT "top_ups_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withdrawals" ADD CONSTRAINT "withdrawals_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withdrawals" ADD CONSTRAINT "withdrawals_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pick_drop_packages" ADD CONSTRAINT "pick_drop_packages_passengerId_fkey" FOREIGN KEY ("passengerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pick_drop_packages" ADD CONSTRAINT "pick_drop_packages_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_pauses" ADD CONSTRAINT "package_pauses_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "pick_drop_packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_trips" ADD CONSTRAINT "daily_trips_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "pick_drop_packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "pick_drop_packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
