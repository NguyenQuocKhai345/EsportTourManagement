ALTER TABLE "categories"
  ADD COLUMN "rankMinId" INTEGER,
  ADD COLUMN "rankMaxId" INTEGER;

CREATE INDEX "categories_rankMinId_idx" ON "categories"("rankMinId");
CREATE INDEX "categories_rankMaxId_idx" ON "categories"("rankMaxId");

ALTER TABLE "categories"
  ADD CONSTRAINT "categories_rankMinId_fkey"
  FOREIGN KEY ("rankMinId") REFERENCES "game_ranks"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "categories"
  ADD CONSTRAINT "categories_rankMaxId_fkey"
  FOREIGN KEY ("rankMaxId") REFERENCES "game_ranks"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "categories"
  ADD CONSTRAINT "categories_rank_bounds_pair_check"
  CHECK (("rankMinId" IS NULL) = ("rankMaxId" IS NULL));
