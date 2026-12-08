CREATE TABLE "game_rating_configs" (
    "id" SERIAL NOT NULL,
    "gameId" INTEGER NOT NULL,
    "experienceCapYears" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "matchesCap" INTEGER NOT NULL DEFAULT 2000,
    "formulaVersion" VARCHAR(30) NOT NULL DEFAULT 'v1',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "game_rating_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "game_rating_configs_gameId_key"
  ON "game_rating_configs"("gameId");

ALTER TABLE "game_rating_configs"
  ADD CONSTRAINT "game_rating_configs_gameId_fkey"
  FOREIGN KEY ("gameId") REFERENCES "games"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "game_rating_configs"
  ADD CONSTRAINT "game_rating_configs_experience_cap_check"
  CHECK ("experienceCapYears" > 0);
ALTER TABLE "game_rating_configs"
  ADD CONSTRAINT "game_rating_configs_matches_cap_check"
  CHECK ("matchesCap" > 0);

ALTER TABLE "player_ratings"
  ADD COLUMN "gameRating" DOUBLE PRECISION,
  ADD COLUMN "systemRating" DOUBLE PRECISION,
  ADD COLUMN "currentRankId" INTEGER,
  ADD COLUMN "rankPoints" DOUBLE PRECISION,
  ADD COLUMN "rankSeason" VARCHAR(80),
  ADD COLUMN "rankUpdatedAt" TIMESTAMP(3),
  ADD COLUMN "gameAccountName" VARCHAR(100),
  ADD COLUMN "gameAccountId" VARCHAR(100),
  ADD COLUMN "winRate" DOUBLE PRECISION,
  ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "gameRatingUpdatedAt" TIMESTAMP(3),
  ADD COLUMN "systemRatingUpdatedAt" TIMESTAMP(3);

CREATE INDEX "player_ratings_gameId_systemRating_idx"
  ON "player_ratings"("gameId", "systemRating");
CREATE INDEX "player_ratings_userId_isActive_idx"
  ON "player_ratings"("userId", "isActive");
CREATE INDEX "player_ratings_currentRankId_idx"
  ON "player_ratings"("currentRankId");

ALTER TABLE "player_ratings"
  ADD CONSTRAINT "player_ratings_currentRankId_fkey"
  FOREIGN KEY ("currentRankId") REFERENCES "game_ranks"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "player_ratings"
  ADD CONSTRAINT "player_ratings_gameRating_range_check"
  CHECK ("gameRating" IS NULL OR ("gameRating" >= 0 AND "gameRating" <= 100));
ALTER TABLE "player_ratings"
  ADD CONSTRAINT "player_ratings_systemRating_range_check"
  CHECK ("systemRating" IS NULL OR ("systemRating" >= 0 AND "systemRating" <= 100));
ALTER TABLE "player_ratings"
  ADD CONSTRAINT "player_ratings_yearsPlaying_nonnegative_check"
  CHECK ("yearsPlaying" IS NULL OR "yearsPlaying" >= 0);
ALTER TABLE "player_ratings"
  ADD CONSTRAINT "player_ratings_matchesPlayed_nonnegative_check"
  CHECK ("matchesPlayed" IS NULL OR "matchesPlayed" >= 0);
ALTER TABLE "player_ratings"
  ADD CONSTRAINT "player_ratings_winRate_range_check"
  CHECK ("winRate" IS NULL OR ("winRate" >= 0 AND "winRate" <= 100));
ALTER TABLE "player_ratings"
  ADD CONSTRAINT "player_ratings_rankPoints_nonnegative_check"
  CHECK ("rankPoints" IS NULL OR "rankPoints" >= 0);

ALTER TABLE "rating_history"
  ADD COLUMN "ratingScaleVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "rating_history"
  ALTER COLUMN "ratingScaleVersion" SET DEFAULT 1;
