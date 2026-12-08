export interface GameRatingInputs {
  rankScore?: number | null;
  yearsPlaying?: number | null;
  matchesPlayed?: number | null;
  winRate?: number | null;
}

export interface GameRatingConfigValues {
  experienceCapYears: number;
  matchesCap: number;
}

export function calculateGameRating(
  input: GameRatingInputs,
  config: GameRatingConfigValues,
): number {
  const rankScore = input.rankScore ?? 0;
  const experienceScore =
    input.yearsPlaying == null
      ? 0
      : Math.min((input.yearsPlaying / config.experienceCapYears) * 100, 100);
  const matchScore =
    input.matchesPlayed == null
      ? 0
      : Math.min((input.matchesPlayed / config.matchesCap) * 100, 100);
  const winRateScore = input.winRate ?? 0;

  const score =
    0.4 * rankScore +
    0.15 * experienceScore +
    0.2 * matchScore +
    0.25 * winRateScore;
  return Math.round(Math.min(Math.max(score, 0), 100) * 100) / 100;
}
