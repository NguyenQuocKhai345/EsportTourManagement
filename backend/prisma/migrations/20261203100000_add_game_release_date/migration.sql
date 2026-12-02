ALTER TABLE "games"
  ADD COLUMN "releaseDate" DATE;

UPDATE "games"
SET "releaseDate" = CASE "slug"
  WHEN 'league-of-legends' THEN DATE '2009-10-27'
  WHEN 'lien-quan-mobile' THEN DATE '2016-11-21'
  WHEN 'valorant' THEN DATE '2020-06-02'
  WHEN 'free-fire' THEN DATE '2017-12-04'
  WHEN 'fc-online' THEN DATE '2018-06-14'
  ELSE NULL
END
WHERE "slug" IN (
  'league-of-legends',
  'lien-quan-mobile',
  'valorant',
  'free-fire',
  'fc-online'
);