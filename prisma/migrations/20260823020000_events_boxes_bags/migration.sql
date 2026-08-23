-- Events, boxes, bags and costume allocations.
--
-- Purely additive: new tables only, nothing existing is altered or dropped.
--
-- The two shapes are deliberately different, and it is the crux of the model:
-- a BOX is an allocation (props for a group, collected as one unit by the lead
-- it is assigned to), while a BAG is only storage (costumes, belongs to nobody,
-- never collected). Costumes are allocated to PEOPLE; the bag merely says where
-- to find one. Inventory is therefore counted on the item, never on the bag,
-- and one costume may sit in several bags at once.
--
-- Box.collectedAt plus UNIQUE(eventId, label) is what stops two desks both
-- handing out Box #12 — it is one physical object.

-- CreateTable
CREATE TABLE "Event" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bag" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Bag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BagItem" (
    "id" TEXT NOT NULL,
    "bagId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "BagItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Box" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "leadPersonId" TEXT NOT NULL,
    "groupName" TEXT,
    "isPacked" BOOLEAN NOT NULL DEFAULT false,
    "collectedAt" TIMESTAMP(3),
    "collectedByPersonId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Box_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoxItem" (
    "id" TEXT NOT NULL,
    "boxId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "plannedQty" INTEGER NOT NULL,
    "packedQty" INTEGER,

    CONSTRAINT "BoxItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostumeAllocation" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostumeAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Event_code_key" ON "Event"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Event_name_key" ON "Event"("name");

-- CreateIndex
CREATE INDEX "Event_isActive_idx" ON "Event"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Bag_label_key" ON "Bag"("label");

-- CreateIndex
CREATE INDEX "BagItem_itemId_idx" ON "BagItem"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "BagItem_bagId_itemId_key" ON "BagItem"("bagId", "itemId");

-- CreateIndex
CREATE INDEX "Box_leadPersonId_idx" ON "Box"("leadPersonId");

-- CreateIndex
CREATE INDEX "Box_eventId_idx" ON "Box"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "Box_eventId_label_key" ON "Box"("eventId", "label");

-- CreateIndex
CREATE INDEX "BoxItem_itemId_idx" ON "BoxItem"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "BoxItem_boxId_itemId_key" ON "BoxItem"("boxId", "itemId");

-- CreateIndex
CREATE INDEX "CostumeAllocation_personId_idx" ON "CostumeAllocation"("personId");

-- CreateIndex
CREATE INDEX "CostumeAllocation_itemId_idx" ON "CostumeAllocation"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "CostumeAllocation_eventId_personId_key" ON "CostumeAllocation"("eventId", "personId");

-- AddForeignKey
ALTER TABLE "BagItem" ADD CONSTRAINT "BagItem_bagId_fkey" FOREIGN KEY ("bagId") REFERENCES "Bag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BagItem" ADD CONSTRAINT "BagItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Box" ADD CONSTRAINT "Box_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Box" ADD CONSTRAINT "Box_leadPersonId_fkey" FOREIGN KEY ("leadPersonId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoxItem" ADD CONSTRAINT "BoxItem_boxId_fkey" FOREIGN KEY ("boxId") REFERENCES "Box"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoxItem" ADD CONSTRAINT "BoxItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostumeAllocation" ADD CONSTRAINT "CostumeAllocation_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostumeAllocation" ADD CONSTRAINT "CostumeAllocation_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostumeAllocation" ADD CONSTRAINT "CostumeAllocation_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

