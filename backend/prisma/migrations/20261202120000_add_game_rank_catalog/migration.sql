-- Add the fixed tournament type and per-game rank catalog used by player profiles.
ALTER TABLE "games"
  ADD COLUMN "participationType" "ParticipationType" NOT NULL DEFAULT 'TEAM';

CREATE TABLE "game_ranks" (
    "id" SERIAL NOT NULL,
    "gameId" INTEGER NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "tier" VARCHAR(60) NOT NULL,
    "division" VARCHAR(20),
    "sortOrder" INTEGER NOT NULL,
    "rankScore" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "game_ranks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "game_ranks_gameId_code_key"
  ON "game_ranks"("gameId", "code");
CREATE INDEX "game_ranks_gameId_sortOrder_idx"
  ON "game_ranks"("gameId", "sortOrder");
CREATE INDEX "game_ranks_gameId_rankScore_idx"
  ON "game_ranks"("gameId", "rankScore");

ALTER TABLE "game_ranks"
  ADD CONSTRAINT "game_ranks_gameId_fkey"
  FOREIGN KEY ("gameId") REFERENCES "games"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "game_ranks"
  ADD CONSTRAINT "game_ranks_sortOrder_positive_check"
  CHECK ("sortOrder" > 0);
ALTER TABLE "game_ranks"
  ADD CONSTRAINT "game_ranks_score_range_check"
  CHECK ("rankScore" >= 0 AND "rankScore" <= 100);
