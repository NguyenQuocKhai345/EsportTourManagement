import { calculateGameRating } from './game-rating-calculator';

describe('calculateGameRating', () => {
  it('applies the configured 0-100 weighted formula', () => {
    expect(
      calculateGameRating(
        { rankScore: 75, yearsPlaying: 5, matchesPlayed: 1000, winRate: 80 },
        { experienceCapYears: 10, matchesCap: 2000 },
      ),
    ).toBe(67.5);
  });

  it('uses zero for missing profile inputs and caps experience and matches', () => {
    expect(
      calculateGameRating(
        { rankScore: 100, yearsPlaying: 20, matchesPlayed: 5000 },
        { experienceCapYears: 10, matchesCap: 2000 },
      ),
    ).toBe(75);
  });

  it('gives the full experience component at the current game-age maximum', () => {
    expect(
      calculateGameRating(
        { yearsPlaying: 6.5 },
        { experienceCapYears: 6.5, matchesCap: 2000 },
      ),
    ).toBe(15);
  });
});
