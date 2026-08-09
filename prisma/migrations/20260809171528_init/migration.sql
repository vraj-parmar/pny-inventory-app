-- CreateEnum
CREATE TYPE "Role" AS ENUM ('OWNER', 'ADMIN', 'LOGISTICS', 'EOD_CHECKER', 'VOLUNTEER');

-- CreateEnum
CREATE TYPE "GenderScope" AS ENUM ('GENTS', 'LADIES', 'BOTH');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('GENTS', 'LADIES');

-- CreateEnum
CREATE TYPE "ItemType" AS ENUM ('PROP', 'COSTUME');

-- CreateEnum
CREATE TYPE "Location" AS ENUM ('INDIA', 'USA', 'LONDON', 'PARIS');

-- CreateEnum
CREATE TYPE "CheckoutStatus" AS ENUM ('AWAITING_HANDOVER', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReturnStatus" AS ENUM ('AWAITING_DROPOFF', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReturnCondition" AS ENUM ('GOOD', 'DAMAGED', 'LOST');

-- CreateEnum
CREATE TYPE "EodStatus" AS ENUM ('AWAITING_EOD', 'VERIFIED', 'FAILED');

-- CreateEnum
CREATE TYPE "ShipmentMode" AS ENUM ('CONTAINER', 'VEHICLE', 'AIR', 'HAND_CARRY');

-- CreateEnum
CREATE TYPE "ShipmentLeg" AS ENUM ('ARRIVE_LONDON', 'LONDON_TO_PARIS', 'ARRIVE_PARIS', 'OUTBOUND_FROM_PARIS');

-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('PLANNED', 'DEPARTED', 'ARRIVED', 'RECEIVED');

-- CreateEnum
CREATE TYPE "EodFailReason" AS ENUM ('NOT_ON_SHELF', 'WRONG_QUANTITY', 'WRONG_ITEM', 'OTHER');

-- CreateEnum
CREATE TYPE "AuditOutcome" AS ENUM ('SUCCESS', 'FAILURE', 'DENIED');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('AUTH_SIGN_IN', 'AUTH_SIGN_IN_DENIED', 'AUTH_SIGN_OUT', 'PERSON_LOOKUP', 'PERSON_LOOKUP_NOT_FOUND', 'PERSON_LOOKUP_OUT_OF_SCOPE', 'PHONE_REVEALED', 'PHONE_ADDED', 'PHONE_UPDATED', 'CHECKOUT_STARTED', 'CHECKOUT_ABANDONED', 'CHECKOUT_CONFIRMED', 'CHECKOUT_COMPLETED', 'CHECKOUT_CANCELLED', 'RETURN_STARTED', 'RETURN_ABANDONED', 'RETURN_SUBMITTED', 'RETURN_ON_BEHALF', 'RETURN_COMPLETED', 'RETURN_CANCELLED', 'EOD_VERIFIED', 'EOD_FAILED', 'ITEM_CREATED', 'ITEM_UPDATED', 'ITEM_LOCATION_SET', 'ITEM_STOCK_ADJUSTED', 'GROUP_CREATED', 'GROUP_UPDATED', 'GROUP_ALLOCATION_CHANGED', 'GROUP_PACKED', 'GROUP_LEAD_CHANGED', 'SHIPMENT_CREATED', 'SHIPMENT_UPDATED', 'SHIPMENT_DEPARTED', 'SHIPMENT_DEPARTURE_UNDONE', 'SHIPMENT_ARRIVED', 'SHIPMENT_ARRIVAL_UNDONE', 'SHIPMENT_RECEIVED', 'SHIPMENT_DISCREPANCY_RECORDED', 'USER_CREATED', 'USER_ROLE_CHANGED', 'USER_SCOPE_CHANGED', 'USER_DEACTIVATED', 'AUDITOR_GRANTED', 'AUDITOR_REVOKED', 'ACCESS_DENIED', 'IMPORT_RUN', 'EXPORT_GENERATED', 'BACKUP_SYNCED', 'RECONCILIATION_RUN', 'RECONCILIATION_MISMATCH', 'CONTACT_PURGED', 'SETTING_UPDATED', 'AUDIT_VIEWED', 'AUDIT_SEARCHED', 'AUDIT_EXPORTED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "image" TEXT,
    "role" "Role" NOT NULL DEFAULT 'VOLUNTEER',
    "genderScope" "GenderScope" NOT NULL DEFAULT 'BOTH',
    "isAuditor" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "emailVerified" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "refresh_token" TEXT,
    "access_token" TEXT,
    "expires_at" INTEGER,
    "token_type" TEXT,
    "scope" TEXT,
    "id_token" TEXT,
    "session_state" TEXT,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "sessionToken" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationToken" (
    "identifier" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL
);

-- CreateTable
CREATE TABLE "Person" (
    "id" TEXT NOT NULL,
    "sid" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "surname" TEXT NOT NULL,
    "gender" "Gender" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "importedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonContact" (
    "personId" TEXT NOT NULL,
    "phoneE164" TEXT,
    "phoneCountry" TEXT,
    "email" TEXT,
    "updatedByUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PersonContact_pkey" PRIMARY KEY ("personId")
);

-- CreateTable
CREATE TABLE "Item" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" "ItemType" NOT NULL,
    "seq" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "photoUrl" TEXT,
    "totalQty" INTEGER NOT NULL DEFAULT 0,
    "rack" INTEGER,
    "rowLetter" TEXT,
    "box" INTEGER,
    "origin" "Location" NOT NULL DEFAULT 'LONDON',
    "damagedQty" INTEGER NOT NULL DEFAULT 0,
    "lostQty" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutTransaction" (
    "id" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "personId" TEXT NOT NULL,
    "performedByUserId" TEXT NOT NULL,
    "groupId" TEXT,
    "status" "CheckoutStatus" NOT NULL DEFAULT 'AWAITING_HANDOVER',
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "CheckoutTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutLine" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "expectedReturnDate" DATE NOT NULL,
    "verifiedReturnedQty" INTEGER NOT NULL DEFAULT 0,
    "pendingReturnedQty" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnTransaction" (
    "id" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "personId" TEXT NOT NULL,
    "returnedByPersonId" TEXT,
    "performedByUserId" TEXT NOT NULL,
    "status" "ReturnStatus" NOT NULL DEFAULT 'AWAITING_DROPOFF',
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ReturnTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnLine" (
    "id" TEXT NOT NULL,
    "returnTransactionId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "condition" "ReturnCondition" NOT NULL,
    "qty" INTEGER NOT NULL,
    "eodStatus" "EodStatus" NOT NULL DEFAULT 'AWAITING_EOD',
    "eodCheckedByUserId" TEXT,
    "eodCheckedAt" TIMESTAMP(3),
    "eodFailReason" "EodFailReason",
    "eodNote" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReturnLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnAllocation" (
    "id" TEXT NOT NULL,
    "returnLineId" TEXT NOT NULL,
    "checkoutLineId" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "reversedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReturnAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Group" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "leadPersonId" TEXT NOT NULL,
    "gender" "Gender" NOT NULL,
    "notes" TEXT,
    "isPacked" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupAllocation" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "plannedQty" INTEGER NOT NULL,
    "packedQty" INTEGER,
    "packedAt" TIMESTAMP(3),
    "packedByUserId" TEXT,

    CONSTRAINT "GroupAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "mode" "ShipmentMode" NOT NULL,
    "leg" "ShipmentLeg" NOT NULL,
    "origin" "Location" NOT NULL,
    "destination" "Location" NOT NULL,
    "plannedDepartureDate" DATE,
    "plannedArrivalDate" DATE,
    "departedAt" TIMESTAMP(3),
    "departedByUserId" TEXT,
    "arrivedAt" TIMESTAMP(3),
    "arrivedByUserId" TEXT,
    "status" "ShipmentStatus" NOT NULL DEFAULT 'PLANNED',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentLine" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "expectedQty" INTEGER NOT NULL,
    "receivedQty" INTEGER,
    "discrepancyNote" TEXT,
    "receivedAt" TIMESTAMP(3),
    "receivedByUserId" TEXT,

    CONSTRAINT "ShipmentLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" TEXT,
    "actorEmail" TEXT,
    "action" "AuditAction" NOT NULL,
    "outcome" "AuditOutcome" NOT NULL DEFAULT 'SUCCESS',
    "entityType" TEXT,
    "entityId" TEXT,
    "subjectPersonSid" TEXT,
    "summary" TEXT NOT NULL,
    "data" JSONB,
    "requestId" UUID,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedByUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- CreateIndex
CREATE INDEX "User_isActive_idx" ON "User"("isActive");

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Account_provider_providerAccountId_key" ON "Account"("provider", "providerAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_sessionToken_key" ON "Session"("sessionToken");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationToken_token_key" ON "VerificationToken"("token");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationToken_identifier_token_key" ON "VerificationToken"("identifier", "token");

-- CreateIndex
CREATE UNIQUE INDEX "Person_sid_key" ON "Person"("sid");

-- CreateIndex
CREATE INDEX "Person_surname_firstName_idx" ON "Person"("surname", "firstName");

-- CreateIndex
CREATE INDEX "Person_gender_idx" ON "Person"("gender");

-- CreateIndex
CREATE INDEX "Person_isActive_idx" ON "Person"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Item_code_key" ON "Item"("code");

-- CreateIndex
CREATE INDEX "Item_rack_rowLetter_box_idx" ON "Item"("rack", "rowLetter", "box");

-- CreateIndex
CREATE INDEX "Item_name_idx" ON "Item"("name");

-- CreateIndex
CREATE INDEX "Item_type_idx" ON "Item"("type");

-- CreateIndex
CREATE INDEX "Item_isActive_idx" ON "Item"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Item_type_seq_key" ON "Item"("type", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutTransaction_requestId_key" ON "CheckoutTransaction"("requestId");

-- CreateIndex
CREATE INDEX "CheckoutTransaction_personId_idx" ON "CheckoutTransaction"("personId");

-- CreateIndex
CREATE INDEX "CheckoutTransaction_status_idx" ON "CheckoutTransaction"("status");

-- CreateIndex
CREATE INDEX "CheckoutTransaction_createdAt_idx" ON "CheckoutTransaction"("createdAt");

-- CreateIndex
CREATE INDEX "CheckoutTransaction_groupId_idx" ON "CheckoutTransaction"("groupId");

-- CreateIndex
CREATE INDEX "CheckoutLine_personId_itemId_idx" ON "CheckoutLine"("personId", "itemId");

-- CreateIndex
CREATE INDEX "CheckoutLine_expectedReturnDate_idx" ON "CheckoutLine"("expectedReturnDate");

-- CreateIndex
CREATE INDEX "CheckoutLine_transactionId_idx" ON "CheckoutLine"("transactionId");

-- CreateIndex
CREATE INDEX "CheckoutLine_itemId_idx" ON "CheckoutLine"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnTransaction_requestId_key" ON "ReturnTransaction"("requestId");

-- CreateIndex
CREATE INDEX "ReturnTransaction_personId_idx" ON "ReturnTransaction"("personId");

-- CreateIndex
CREATE INDEX "ReturnTransaction_status_idx" ON "ReturnTransaction"("status");

-- CreateIndex
CREATE INDEX "ReturnTransaction_createdAt_idx" ON "ReturnTransaction"("createdAt");

-- CreateIndex
CREATE INDEX "ReturnLine_eodStatus_idx" ON "ReturnLine"("eodStatus");

-- CreateIndex
CREATE INDEX "ReturnLine_returnTransactionId_idx" ON "ReturnLine"("returnTransactionId");

-- CreateIndex
CREATE INDEX "ReturnLine_itemId_idx" ON "ReturnLine"("itemId");

-- CreateIndex
CREATE INDEX "ReturnLine_createdAt_idx" ON "ReturnLine"("createdAt");

-- CreateIndex
CREATE INDEX "ReturnAllocation_returnLineId_idx" ON "ReturnAllocation"("returnLineId");

-- CreateIndex
CREATE INDEX "ReturnAllocation_checkoutLineId_idx" ON "ReturnAllocation"("checkoutLineId");

-- CreateIndex
CREATE INDEX "ReturnAllocation_reversedAt_idx" ON "ReturnAllocation"("reversedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Group_name_key" ON "Group"("name");

-- CreateIndex
CREATE INDEX "Group_leadPersonId_idx" ON "Group"("leadPersonId");

-- CreateIndex
CREATE INDEX "Group_gender_idx" ON "Group"("gender");

-- CreateIndex
CREATE INDEX "GroupAllocation_itemId_idx" ON "GroupAllocation"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "GroupAllocation_groupId_itemId_key" ON "GroupAllocation"("groupId", "itemId");

-- CreateIndex
CREATE INDEX "Shipment_status_idx" ON "Shipment"("status");

-- CreateIndex
CREATE INDEX "Shipment_leg_idx" ON "Shipment"("leg");

-- CreateIndex
CREATE INDEX "Shipment_plannedArrivalDate_idx" ON "Shipment"("plannedArrivalDate");

-- CreateIndex
CREATE INDEX "ShipmentLine_itemId_idx" ON "ShipmentLine"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentLine_shipmentId_itemId_key" ON "ShipmentLine"("shipmentId", "itemId");

-- CreateIndex
CREATE INDEX "AuditLog_at_idx" ON "AuditLog"("at");

-- CreateIndex
CREATE INDEX "AuditLog_actorUserId_idx" ON "AuditLog"("actorUserId");

-- CreateIndex
CREATE INDEX "AuditLog_action_idx" ON "AuditLog"("action");

-- CreateIndex
CREATE INDEX "AuditLog_subjectPersonSid_idx" ON "AuditLog"("subjectPersonSid");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonContact" ADD CONSTRAINT "PersonContact_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonContact" ADD CONSTRAINT "PersonContact_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutTransaction" ADD CONSTRAINT "CheckoutTransaction_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutTransaction" ADD CONSTRAINT "CheckoutTransaction_performedByUserId_fkey" FOREIGN KEY ("performedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutTransaction" ADD CONSTRAINT "CheckoutTransaction_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutLine" ADD CONSTRAINT "CheckoutLine_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "CheckoutTransaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutLine" ADD CONSTRAINT "CheckoutLine_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutLine" ADD CONSTRAINT "CheckoutLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnTransaction" ADD CONSTRAINT "ReturnTransaction_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnTransaction" ADD CONSTRAINT "ReturnTransaction_returnedByPersonId_fkey" FOREIGN KEY ("returnedByPersonId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnTransaction" ADD CONSTRAINT "ReturnTransaction_performedByUserId_fkey" FOREIGN KEY ("performedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_returnTransactionId_fkey" FOREIGN KEY ("returnTransactionId") REFERENCES "ReturnTransaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_eodCheckedByUserId_fkey" FOREIGN KEY ("eodCheckedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnAllocation" ADD CONSTRAINT "ReturnAllocation_returnLineId_fkey" FOREIGN KEY ("returnLineId") REFERENCES "ReturnLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnAllocation" ADD CONSTRAINT "ReturnAllocation_checkoutLineId_fkey" FOREIGN KEY ("checkoutLineId") REFERENCES "CheckoutLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnAllocation" ADD CONSTRAINT "ReturnAllocation_reversedByUserId_fkey" FOREIGN KEY ("reversedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Group" ADD CONSTRAINT "Group_leadPersonId_fkey" FOREIGN KEY ("leadPersonId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupAllocation" ADD CONSTRAINT "GroupAllocation_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupAllocation" ADD CONSTRAINT "GroupAllocation_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupAllocation" ADD CONSTRAINT "GroupAllocation_packedByUserId_fkey" FOREIGN KEY ("packedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_departedByUserId_fkey" FOREIGN KEY ("departedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_arrivedByUserId_fkey" FOREIGN KEY ("arrivedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_receivedByUserId_fkey" FOREIGN KEY ("receivedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppSetting" ADD CONSTRAINT "AppSetting_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
