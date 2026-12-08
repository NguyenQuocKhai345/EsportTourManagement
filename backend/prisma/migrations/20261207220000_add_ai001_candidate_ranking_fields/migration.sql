ALTER TABLE "ai_candidate_ranking_runs"
  ADD COLUMN "requestId" VARCHAR(64),
  ADD COLUMN "contractVersion" VARCHAR(30),
  ADD COLUMN "provider" VARCHAR(60);

ALTER TABLE "ai_candidate_ranking_items"
  ADD COLUMN "confidence" DOUBLE PRECISION,
  ADD COLUMN "preferredRatingSource" VARCHAR(40),
  ADD COLUMN "analysis" JSONB;
