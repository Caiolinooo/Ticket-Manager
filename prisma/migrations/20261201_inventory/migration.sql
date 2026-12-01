CREATE TABLE IF NOT EXISTS "ticket_support"."InventoryItem" (
  "id" TEXT NOT NULL,
  "sheet" TEXT NOT NULL,
  "rowKey" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT '',
  "brand" TEXT NOT NULL DEFAULT '',
  "model" TEXT NOT NULL DEFAULT '',
  "serial" TEXT NOT NULL DEFAULT '',
  "assetName" TEXT NOT NULL DEFAULT '',
  "assignedTo" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT '',
  "location" TEXT NOT NULL DEFAULT '',
  "data" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ticket_support"."InventoryChange" (
  "id" TEXT NOT NULL,
  "itemId" TEXT,
  "sheet" TEXT NOT NULL,
  "rowKey" TEXT NOT NULL,
  "itemLabel" TEXT NOT NULL DEFAULT '',
  "action" TEXT NOT NULL,
  "diff" JSONB NOT NULL,
  "source" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "authorId" TEXT,
  "authorName" TEXT NOT NULL,
  "decidedById" TEXT,
  "decidedBy" TEXT,
  "decidedAt" TIMESTAMP(3),
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryChange_itemId_fkey" FOREIGN KEY ("itemId")
    REFERENCES "ticket_support"."InventoryItem"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "InventoryItem_sheet_rowKey_key" ON "ticket_support"."InventoryItem" ("sheet", "rowKey");
CREATE INDEX IF NOT EXISTS "InventoryItem_type_idx" ON "ticket_support"."InventoryItem" ("type");
CREATE INDEX IF NOT EXISTS "InventoryItem_status_idx" ON "ticket_support"."InventoryItem" ("status");
CREATE INDEX IF NOT EXISTS "InventoryChange_status_createdAt_idx" ON "ticket_support"."InventoryChange" ("status", "createdAt");
CREATE INDEX IF NOT EXISTS "InventoryChange_itemId_idx" ON "ticket_support"."InventoryChange" ("itemId");
