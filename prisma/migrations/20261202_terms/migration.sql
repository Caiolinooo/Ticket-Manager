-- Termos de responsabilidade (AN-TI-002) e vínculos de nomes do estoque com o Portal
CREATE TABLE IF NOT EXISTS "ticket_support"."AssigneeLink" (
  "id"           TEXT NOT NULL,
  "label"        TEXT NOT NULL,
  "rawLabel"     TEXT NOT NULL,
  "portalUserId" TEXT,
  "ignored"      BOOLEAN NOT NULL DEFAULT false,
  "createdById"  TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AssigneeLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AssigneeLink_label_key" ON "ticket_support"."AssigneeLink"("label");

CREATE TABLE IF NOT EXISTS "ticket_support"."ResponsibilityTerm" (
  "id"            TEXT NOT NULL,
  "kind"          TEXT NOT NULL,
  "status"        TEXT NOT NULL,
  "source"        TEXT NOT NULL,
  "parentId"      TEXT,
  "portalUserId"  TEXT NOT NULL,
  "employee"      JSONB NOT NULL,
  "items"         JSONB NOT NULL,
  "condition"     JSONB,
  "eventDate"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "note"          TEXT,
  "signaturePng"  BYTEA,
  "signedAt"      TIMESTAMP(3),
  "signedVia"     TEXT,
  "signedMeta"    JSONB,
  "contentHash"   TEXT,
  "smbPath"       TEXT,
  "events"        JSONB NOT NULL DEFAULT '[]',
  "createdById"   TEXT,
  "createdByName" TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ResponsibilityTerm_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ResponsibilityTerm_portalUserId_idx" ON "ticket_support"."ResponsibilityTerm"("portalUserId");
CREATE INDEX IF NOT EXISTS "ResponsibilityTerm_status_idx" ON "ticket_support"."ResponsibilityTerm"("status");
