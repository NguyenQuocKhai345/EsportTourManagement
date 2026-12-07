import { BadRequestException } from '@nestjs/common';
import {
  AI001_CONTRACT_VERSION,
  AI001_TASK_CODE,
  Ai001CandidateRankingInput,
} from '../../../ai-contracts/ai001-candidate-ranking.contract';
import { Ai001CandidateRankingHandler } from './ai001-candidate-ranking.handler';

describe('Ai001CandidateRankingHandler', () => {
  const handler = new Ai001CandidateRankingHandler();
  const baseContext = {
    requestId: '11111111-1111-4111-8111-111111111111',
    taskCode: AI001_TASK_CODE,
    contractVersion: AI001_CONTRACT_VERSION,
  };

  function makeBaseInput(
    candidates: Ai001CandidateRankingInput['candidates'],
  ): Ai001CandidateRankingInput {
    return {
      evaluatedAt: '2026-12-07T12:00:00.000Z',
      game: {
        id: 1,
        name: 'League of Legends',
        slug: 'league-of-legends',
        participationType: 'TEAM',
      },
      category: {
        id: 10,
        name: 'LoL Sinh Viên',
        minPlayers: 5,
        maxPlayers: 6,
        rankMin: { id: 1, name: 'Vàng IV', sortOrder: 10, rankScore: 40 },
        rankMax: { id: 2, name: 'Kim Cương I', sortOrder: 25, rankScore: 80 },
        eligibilityNotes: 'Ưu tiên tinh thần đồng đội.',
        eligibilityRules: [],
      },
      team: {
        id: 100,
        name: 'Dragon Esports',
        currentMemberCount: 4,
        openSlots: 2,
        rosterSummary: {
          profiledMemberCount: 4,
          averageGameRating: 72,
          averageSystemRating: 74,
          averageRankScore: 68,
        },
      },
      candidates,
    };
  }

  it('evaluates Game Rating freshness and System Rating evidence independently without lowering skill for stale data', async () => {
    const input = makeBaseInput([
      {
        // Higher raw Game Rating (78), but stale (200 days old) and 0 verified matches
        joinRequestId: 101,
        requestedAt: '2026-12-06T10:00:00.000Z',
        message: null,
        hasActiveProfile: true,
        profile: {
          gameRating: 78,
          gameRatingUpdatedAt: '2026-05-20T00:00:00.000Z',
          systemRating: 78,
          systemRatingUpdatedAt: '2026-05-20T00:00:00.000Z',
          currentRank: {
            id: 18,
            name: 'Kim Cương III',
            tier: 'Kim Cương',
            sortOrder: 23,
            rankScore: 76,
          },
          rankPoints: 50,
          rankSeason: '2026 S1',
          rankUpdatedAt: '2026-05-20T00:00:00.000Z',
          yearsPlaying: 4,
          matchesPlayed: 800,
          winRate: 53,
        },
        systemRatingEvidence: {
          verifiedMatchCount: 0,
          adminAdjustmentCount: 0,
          userProvidedCount: 1,
          totalHistoryCount: 1,
          latestVerifiedMatchAt: null,
        },
      },
      {
        // Slightly lower System Rating (76), but 10 verified system matches recently
        joinRequestId: 102,
        requestedAt: '2026-12-06T11:00:00.000Z',
        message: 'Mình main Support/Jungle, rảnh tối các ngày trong tuần.',
        hasActiveProfile: true,
        profile: {
          gameRating: 74,
          gameRatingUpdatedAt: '2026-06-01T00:00:00.000Z',
          systemRating: 76,
          systemRatingUpdatedAt: '2026-12-01T00:00:00.000Z',
          currentRank: {
            id: 17,
            name: 'Kim Cương IV',
            tier: 'Kim Cương',
            sortOrder: 22,
            rankScore: 72,
          },
          rankPoints: 40,
          rankSeason: '2026 S2',
          rankUpdatedAt: '2026-12-01T00:00:00.000Z',
          yearsPlaying: 4,
          matchesPlayed: 900,
          winRate: 54,
        },
        systemRatingEvidence: {
          verifiedMatchCount: 10,
          adminAdjustmentCount: 0,
          userProvidedCount: 1,
          totalHistoryCount: 11,
          latestVerifiedMatchAt: '2026-12-01T00:00:00.000Z',
        },
      },
    ]);

    const result = await handler.execute(input, baseContext);
    expect(result.evaluationMode).toBe('RULE_BASED_BASELINE');
    expect(result.missingProfileCount).toBe(0);
    expect(result.rankedCandidates).toHaveLength(2);

    const first = result.rankedCandidates[0];
    const second = result.rankedCandidates[1];

    // Candidate 102 (verified System Rating) ranks ahead of Candidate 101 (stale self-reported higher rating)
    expect(first.joinRequestId).toBe(102);
    expect(first.rank).toBe(1);
    expect(first.preferredRatingSource).toBe('SYSTEM_RATING');
    expect(first.confidenceLevel).toBe('HIGH');
    expect(first.eligibilityStatus).toBe('ELIGIBLE');

    // Candidate 101's effective skill is NOT artificially reduced below 78 just because it is stale
    expect(second.joinRequestId).toBe(101);
    expect(second.rank).toBe(2);
    expect(second.preferredRatingSource).toBe('GAME_RATING');
    expect(second.confidenceLevel).toBe('LOW');
    expect(second.eligibilityStatus).toBe('WARNING');
    expect(second.componentBreakdown.effectiveSkillSignal).toBe(78);
    expect(second.ratingAssessment.gameRatingFreshness).toBe('STALE');
    expect(second.ratingAssessment.explanation).toContain('không chứng minh người chơi yếu đi');
  });

  it('ranks ineligible over-rank candidates and missing-profile candidates below eligible candidates with clear action notice', async () => {
    const input = makeBaseInput([
      {
        // Huge rating (96) but rank exceeds category rankMax -> INELIGIBLE
        joinRequestId: 201,
        requestedAt: '2026-12-06T08:00:00.000Z',
        message: 'Cao thủ 500 LP',
        hasActiveProfile: true,
        profile: {
          gameRating: 96,
          gameRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
          systemRating: 95,
          systemRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
          currentRank: {
            id: 30,
            name: 'Thách Đấu',
            tier: 'Thách Đấu',
            sortOrder: 30,
            rankScore: 100,
          },
          rankPoints: 500,
          rankSeason: '2026 S2',
          rankUpdatedAt: '2026-12-05T00:00:00.000Z',
          yearsPlaying: 6,
          matchesPlayed: 2000,
          winRate: 62,
        },
        systemRatingEvidence: {
          verifiedMatchCount: 12,
          adminAdjustmentCount: 0,
          userProvidedCount: 1,
          totalHistoryCount: 13,
          latestVerifiedMatchAt: '2026-12-04T00:00:00.000Z',
        },
      },
      {
        // Missing Player Game Profile
        joinRequestId: 202,
        requestedAt: '2026-12-06T09:00:00.000Z',
        message: 'Cho mình xin slot mid nhé',
        hasActiveProfile: false,
        profile: null,
        systemRatingEvidence: {
          verifiedMatchCount: 0,
          adminAdjustmentCount: 0,
          userProvidedCount: 0,
          totalHistoryCount: 0,
          latestVerifiedMatchAt: null,
        },
      },
      {
        // Modest but eligible candidate
        joinRequestId: 203,
        requestedAt: '2026-12-06T10:00:00.000Z',
        message: 'Chơi ổn định đường giữa, có mic.',
        hasActiveProfile: true,
        profile: {
          gameRating: 65,
          gameRatingUpdatedAt: '2026-12-01T00:00:00.000Z',
          systemRating: 66,
          systemRatingUpdatedAt: '2026-12-02T00:00:00.000Z',
          currentRank: {
            id: 14,
            name: 'Bạch Kim II',
            tier: 'Bạch Kim',
            sortOrder: 16,
            rankScore: 60,
          },
          rankPoints: 20,
          rankSeason: '2026 S2',
          rankUpdatedAt: '2026-12-01T00:00:00.000Z',
          yearsPlaying: 3,
          matchesPlayed: 600,
          winRate: 51,
        },
        systemRatingEvidence: {
          verifiedMatchCount: 8,
          adminAdjustmentCount: 0,
          userProvidedCount: 1,
          totalHistoryCount: 9,
          latestVerifiedMatchAt: '2026-12-02T00:00:00.000Z',
        },
      },
    ]);

    const result = await handler.execute(input, baseContext);
    expect(result.missingProfileCount).toBe(1);
    expect(result.rankedCandidates.map((c) => c.joinRequestId)).toEqual([203, 201, 202]);

    const eligible = result.rankedCandidates[0];
    expect(eligible.eligibilityStatus).toBe('ELIGIBLE');
    expect(eligible.preferredRatingSource).toBe('BALANCED');
    expect(eligible.confidenceLevel).toBe('HIGH');

    const overRank = result.rankedCandidates[1];
    expect(overRank.eligibilityStatus).toBe('INELIGIBLE');
    expect(overRank.score).toBeLessThan(40);

    const missingProfile = result.rankedCandidates[2];
    expect(missingProfile.eligibilityStatus).toBe('INELIGIBLE');
    expect(missingProfile.preferredRatingSource).toBe('INSUFFICIENT_DATA');
    expect(missingProfile.score).toBe(0);
    expect(missingProfile.profileActionNotice).toContain(
      'Ứng viên hiện chưa có profile đang hoạt động cho tựa game League of Legends',
    );
    expect(missingProfile.reason).toContain('Hồ sơ Game');
  });

  it('rejects SOLO games or empty candidate lists', async () => {
    const soloInput = makeBaseInput([]);
    soloInput.game.participationType = 'SOLO';
    await expect(handler.execute(soloInput, baseContext)).rejects.toThrow(
      BadRequestException,
    );
  });
});
