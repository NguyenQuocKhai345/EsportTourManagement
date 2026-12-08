ALTER TABLE "ai_candidate_ranking_runs"
  ADD COLUMN "summary" TEXT,
  ADD COLUMN "metadata" JSONB;
