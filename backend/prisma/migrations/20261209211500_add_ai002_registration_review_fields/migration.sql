-- AlterTable
ALTER TABLE "registration_ai_reviews"
ADD COLUMN "requestId" VARCHAR(64),
ADD COLUMN "contractVersion" VARCHAR(30),
ADD COLUMN "provider" VARCHAR(60),
ADD COLUMN "confidence" DOUBLE PRECISION,
ADD COLUMN "input" JSONB,
ADD COLUMN "metadata" JSONB;
