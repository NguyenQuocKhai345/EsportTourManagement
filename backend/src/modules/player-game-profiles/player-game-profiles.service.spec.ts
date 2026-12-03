import {
  getGameAgeInYears,
  PlayerGameProfilesService,
} from './player-game-profiles.service';
import { PrismaService } from '../../prisma/prisma.service';
import { BadRequestException } from '../../format-response/errors/error';

describe('PlayerGameProfilesService', () => {
  let service: PlayerGameProfilesService;
  let prisma: any;
  let tx: any;

  beforeEach(() => {
    tx = {
      playerRating: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockImplementation(({ data }) => ({ id: 9, ...data })),
      },
      ratingHistory: { create: jest.fn().mockResolvedValue({ id: 1 }) },
    };
    prisma = {
      client: {
        game: {
          findFirst: jest.fn().mockResolvedValue({
            id: 3,
            ratingConfig: { experienceCapYears: 10, matchesCap: 2000 },
          }),
        },
        gameRank: {
          findFirst: jest.fn().mockResolvedValue({
            id: 12,
            gameId: 3,
            rankScore: 75,
            name: 'Gold',
          }),
        },
        $transaction: jest.fn((callback) => callback(tx)),
      },
    };
    service = new PlayerGameProfilesService(prisma as PrismaService);
  });

  it('initializes System Rating from Game Rating and records its source', async () => {
    const profile = await service.create(8, {
      gameId: 3,
      currentRankId: 12,
      yearsPlaying: 5,
      matchesPlayed: 1000,
      winRate: 80,
    });

    expect(profile.gameRating).toBe(67.5);
    expect(profile.systemRating).toBe(67.5);
    expect(tx.ratingHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        playerRatingId: 9,
        newRating: 67.5,
        ratingScaleVersion: 1,
        reason: expect.any(String),
      }),
    });
  });

  it.each([
    ['current rank', { gameId: 3, yearsPlaying: 5, matchesPlayed: 100, winRate: 50 }],
    ['years played', { gameId: 3, currentRankId: 12, matchesPlayed: 100, winRate: 50 }],
    ['matches played', { gameId: 3, currentRankId: 12, yearsPlaying: 5, winRate: 50 }],
    ['win rate', { gameId: 3, currentRankId: 12, yearsPlaying: 5, matchesPlayed: 100 }],
  ])('requires %s before calculating a rating', async (_field, payload) => {
    await expect(service.create(8, payload as any)).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.client.$transaction).not.toHaveBeenCalled();
  });

  it('calculates game age from release date and rejects experience beyond it', async () => {
    expect(
      getGameAgeInYears(
        new Date('2020-06-02T00:00:00.000Z'),
        new Date('2026-12-03T00:00:00.000Z'),
      ),
    ).toBeCloseTo(6.503, 2);

    prisma.client.game.findFirst.mockResolvedValue({
      id: 3,
      releaseDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
      ratingConfig: { experienceCapYears: 10, matchesCap: 2000 },
    });
    await expect(
      service.create(8, {
        gameId: 3,
        currentRankId: 12,
        yearsPlaying: 1,
        matchesPlayed: 100,
        winRate: 50,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.client.$transaction).not.toHaveBeenCalled();
  });
});
