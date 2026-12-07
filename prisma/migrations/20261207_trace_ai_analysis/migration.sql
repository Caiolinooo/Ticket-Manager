-- Triagem da IA guardada na pendência: gerar o ticket deixa de chamar a IA de novo
ALTER TABLE "ticket_support"."ExternalTrace"
  ADD COLUMN IF NOT EXISTS "aiAnalysis" TEXT;
