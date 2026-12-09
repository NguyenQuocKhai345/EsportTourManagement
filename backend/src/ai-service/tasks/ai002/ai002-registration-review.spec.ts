import {
  AI002_CONTRACT_VERSION,
  AI002_TASK_CODE,
  Ai002CategoryRegistrationReviewInput,
  Ai002PendingRegistrationInput,
  validateAi002Result,
} from '../../../ai-contracts/ai002-registration-review.contract';
import { Ai002RegistrationReviewHandler } from './ai002-registration-review.handler';

function createBaseCategoryInput(
  registrations: Ai002PendingRegistrationInput[],
  overrides: Partial<Ai002CategoryRegistrationReviewInput> = {},
): Ai002CategoryRegistrationReviewInput {
  return {
    evaluatedAt: '2026-12-09T12:00:00.000Z',
    tournament: {
      id: 910001,
      name: 'ETM Student Championship 2026',
      status: 'REGISTRATION_OPEN',
      generalRules: 'Ưu tiên đội hồ sơ minh bạch và bằng chứng đáng tin cậy.',
    },
    game: {
      id: 1,
      name: 'League of Legends',
      slug: 'league-of-legends',
      participationType: 'TEAM',
    },
    category: {
      id: 910101,
      name: 'LoL Sinh viên - Gold đến Master',
      participationType: 'TEAM',
      minPlayers: 2,
      maxPlayers: 5,
      maxTeams: 3,
      acceptedTeamsCount: 1,
      remainingSlots: 2,
      rankMin: { id: 10, name: 'Gold IV', sortOrder: 10, rankScore: 40 },
      rankMax: { id: 25, name: 'Master', sortOrder: 25, rankScore: 88 },
      eligibilityNotes: 'Cung cấp MSSV và Discord.',
      eligibilityRules: [
        {
          id: 910201,
          name: 'Tư cách sinh viên và MSSV',
          description: 'Ghi đủ MSSV theo số thành viên.',
          isRequired: true,
          sortOrder: 1,
        },
        {
          id: 910202,
          name: 'Kênh liên hệ Discord đội trưởng',
          description: 'Cung cấp Discord.',
          isRequired: true,
          sortOrder: 2,
        },
      ],
    },
    acceptedRosterBenchmark: {
      acceptedTeamCount: 1,
      profiledMemberCount: 2,
      averageGameRating: 66,
      averageSystemRating: 68,
      averageRankScore: 68,
    },
    ruleDocuments: [
      {
        id: 910251,
        scope: 'TOURNAMENT_GENERAL',
        title: 'Điều lệ chung',
        mimeType: 'application/pdf',
        isProcessed: true,
        chunks: [
          {
            id: 910261,
            chunkIndex: 0,
            pageNumber: 1,
            content:
              'Điều 3 - Tiêu chí xét duyệt khi vượt chỉ tiêu: ưu tiên hồ sơ đầy đủ và bằng chứng thi đấu xác thực.',
          },
        ],
      },
    ],
    registrations,
    ...overrides,
  };
}

describe('Ai002RegistrationReviewHandler (Category-level Phase 1 baseline)', () => {
  const handler = new Ai002RegistrationReviewHandler();

  it('ranks 4 eligible pending teams competing for 2 remaining slots and recommends APPROVE for top 2 clean teams', async () => {
    const cleanTeam: Ai002PendingRegistrationInput = {
      registrationId: 910501,
      teamId: 910301,
      teamName: 'AI002 Clean Squad',
      teamTag: 'CLN',
      submittedAt: '2026-12-05T10:00:00.000Z',
      application: {
        studentIds: ['2310101', '2310102'],
        captainDiscord: 'capone_hcmut',
      },
      activeMemberCount: 2,
      members: [
        {
          userId: 900003,
          role: 'CAPTAIN',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [],
          hasActiveProfile: true,
          profile: {
            gameRating: 67,
            gameRatingUpdatedAt: '2026-12-03T00:00:00.000Z',
            systemRating: 70,
            systemRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
            currentRank: { id: 20, name: 'Diamond III', sortOrder: 20, rankScore: 74 },
            rankPoints: 50,
            rankSeason: '2026 S2',
            rankUpdatedAt: '2026-12-03T00:00:00.000Z',
            yearsPlaying: 4,
            matchesPlayed: 1100,
            winRate: 54.5,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 8,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 9,
            latestVerifiedMatchAt: '2026-12-05T00:00:00.000Z',
          },
        },
        {
          userId: 900004,
          role: 'MEMBER',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [],
          hasActiveProfile: true,
          profile: {
            gameRating: 62,
            gameRatingUpdatedAt: '2026-11-20T00:00:00.000Z',
            systemRating: 69,
            systemRatingUpdatedAt: '2026-12-06T00:00:00.000Z',
            currentRank: { id: 18, name: 'Emerald III', sortOrder: 18, rankScore: 66 },
            rankPoints: 35,
            rankSeason: '2026 S2',
            rankUpdatedAt: '2026-11-20T00:00:00.000Z',
            yearsPlaying: 3.5,
            matchesPlayed: 950,
            winRate: 53,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 10,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 11,
            latestVerifiedMatchAt: '2026-12-06T00:00:00.000Z',
          },
        },
      ],
    };

    const steadyTeam: Ai002PendingRegistrationInput = {
      registrationId: 910502,
      teamId: 910302,
      teamName: 'AI002 Steady Squad',
      teamTag: 'STD',
      submittedAt: '2026-12-06T10:00:00.000Z',
      application: {
        studentIds: ['2210404', '2210808'],
        captainDiscord: 'freshgrind_lol',
      },
      activeMemberCount: 2,
      members: [
        {
          userId: 900006,
          role: 'CAPTAIN',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [],
          hasActiveProfile: true,
          profile: {
            gameRating: 70,
            gameRatingUpdatedAt: '2026-12-06T00:00:00.000Z',
            systemRating: 63,
            systemRatingUpdatedAt: '2026-10-01T00:00:00.000Z',
            currentRank: { id: 20, name: 'Diamond III', sortOrder: 20, rankScore: 74 },
            rankPoints: 68,
            rankSeason: '2026 S2',
            rankUpdatedAt: '2026-12-06T00:00:00.000Z',
            yearsPlaying: 3,
            matchesPlayed: 1200,
            winRate: 57,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 2,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 3,
            latestVerifiedMatchAt: '2026-10-01T00:00:00.000Z',
          },
        },
        {
          userId: 900010,
          role: 'MEMBER',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [],
          hasActiveProfile: true,
          profile: {
            gameRating: 58,
            gameRatingUpdatedAt: '2026-11-25T00:00:00.000Z',
            systemRating: 64,
            systemRatingUpdatedAt: '2026-12-01T00:00:00.000Z',
            currentRank: { id: 16, name: 'Platinum I', sortOrder: 16, rankScore: 58 },
            rankPoints: 44,
            rankSeason: '2026 S2',
            rankUpdatedAt: '2026-11-25T00:00:00.000Z',
            yearsPlaying: 3,
            matchesPlayed: 750,
            winRate: 52.5,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 3,
            adminAdjustmentCount: 1,
            userProvidedCount: 1,
            totalHistoryCount: 5,
            latestVerifiedMatchAt: '2026-11-20T00:00:00.000Z',
          },
        },
      ],
    };

    const multiCatTeam: Ai002PendingRegistrationInput = {
      registrationId: 910503,
      teamId: 910303,
      teamName: 'AI002 Multi-Cat Squad',
      teamTag: 'MLT',
      submittedAt: '2026-12-07T10:00:00.000Z',
      application: {
        studentIds: ['2310909', '2311212'],
        captainDiscord: 'multicat_cap',
      },
      activeMemberCount: 2,
      members: [
        {
          userId: 900011,
          role: 'CAPTAIN',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [
            { categoryId: 910102, categoryName: 'FC Online - Solo Open' },
          ],
          hasActiveProfile: true,
          profile: {
            gameRating: 50,
            gameRatingUpdatedAt: '2026-12-01T00:00:00.000Z',
            systemRating: 54,
            systemRatingUpdatedAt: '2026-12-02T00:00:00.000Z',
            currentRank: { id: 12, name: 'Gold II', sortOrder: 12, rankScore: 46 },
            rankPoints: 25,
            rankSeason: '2026 S2',
            rankUpdatedAt: '2026-12-01T00:00:00.000Z',
            yearsPlaying: 2,
            matchesPlayed: 420,
            winRate: 51,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 3,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 4,
            latestVerifiedMatchAt: '2026-12-02T00:00:00.000Z',
          },
        },
        {
          userId: 910012,
          role: 'MEMBER',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [],
          hasActiveProfile: true,
          profile: {
            gameRating: 56,
            gameRatingUpdatedAt: '2026-12-01T00:00:00.000Z',
            systemRating: 57,
            systemRatingUpdatedAt: '2026-12-02T00:00:00.000Z',
            currentRank: { id: 16, name: 'Platinum I', sortOrder: 16, rankScore: 58 },
            rankPoints: 40,
            rankSeason: '2026 S2',
            rankUpdatedAt: '2026-12-01T00:00:00.000Z',
            yearsPlaying: 2.5,
            matchesPlayed: 620,
            winRate: 51.5,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 4,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 5,
            latestVerifiedMatchAt: '2026-12-02T00:00:00.000Z',
          },
        },
      ],
    };

    const riskSignalTeam: Ai002PendingRegistrationInput = {
      registrationId: 910504,
      teamId: 910304,
      teamName: 'AI002 Risk Signal Squad',
      teamTag: 'RSK',
      submittedAt: '2026-12-08T10:00:00.000Z',
      application: {
        studentIds: ['2110303'], // thiếu 1 MSSV
        contactNote: 'Chưa có Discord.',
      },
      activeMemberCount: 2,
      members: [
        {
          userId: 900005,
          role: 'CAPTAIN',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [],
          hasActiveProfile: true,
          profile: {
            gameRating: 75,
            gameRatingUpdatedAt: '2026-06-01T00:00:00.000Z', // STALE
            systemRating: 68,
            systemRatingUpdatedAt: '2026-06-01T00:00:00.000Z',
            currentRank: { id: 22, name: 'Diamond I', sortOrder: 22, rankScore: 80 },
            rankPoints: 84,
            rankSeason: '2026 S1',
            rankUpdatedAt: '2026-06-01T00:00:00.000Z',
            yearsPlaying: 5,
            matchesPlayed: 1500,
            winRate: 58,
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
          userId: 900007,
          role: 'MEMBER',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [],
          hasActiveProfile: true,
          profile: {
            gameRating: 82,
            gameRatingUpdatedAt: '2026-12-04T00:00:00.000Z',
            systemRating: 55, // gap = 27 > 20
            systemRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
            currentRank: { id: 25, name: 'Master', sortOrder: 25, rankScore: 88 },
            rankPoints: 120,
            rankSeason: '2026 S2',
            rankUpdatedAt: '2026-12-04T00:00:00.000Z',
            yearsPlaying: 4.5,
            matchesPlayed: 1600,
            winRate: 60,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 8,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 9,
            latestVerifiedMatchAt: '2026-12-05T00:00:00.000Z',
          },
        },
      ],
    };

    const input = createBaseCategoryInput([
      riskSignalTeam,
      multiCatTeam,
      steadyTeam,
      cleanTeam,
    ]);

    const result = await handler.execute(input, {
      requestId: 'req-cat-1',
      taskCode: AI002_TASK_CODE,
      contractVersion: AI002_CONTRACT_VERSION,
    });

    expect(result.evaluationMode).toBe('RULE_BASED_BASELINE');
    expect(result.remainingSlots).toBe(2);
    expect(result.recommendedApproveCount).toBe(2);
    expect(result.reviewCount).toBe(2);
    expect(result.rejectCount).toBe(0);

    expect(result.rankedRegistrations.map((r) => r.registrationId)).toEqual([
      910501,
      910502,
      910503,
      910504,
    ]);
    expect(result.rankedRegistrations[0].recommendation).toBe('APPROVE');
    expect(result.rankedRegistrations[1].recommendation).toBe('APPROVE');
    expect(result.rankedRegistrations[2].recommendation).toBe('REVIEW');
    expect(result.rankedRegistrations[3].recommendation).toBe('REVIEW');
    expect(
      result.rankedRegistrations[0].fitScore,
    ).toBeGreaterThan(result.rankedRegistrations[3].fitScore);

    expect(() =>
      validateAi002Result(
        result,
        input.registrations.map((r) => ({
          registrationId: r.registrationId,
          memberUserIds: r.members.map((m) => m.userId),
        })),
        [910201, 910202],
      ),
    ).not.toThrow();
  });

  it('defensively places a team that lost profile/rank validity after submission at the bottom with REJECT', async () => {
    const validTeam: Ai002PendingRegistrationInput = {
      registrationId: 910501,
      teamId: 910301,
      teamName: 'Clean Squad',
      teamTag: 'CLN',
      submittedAt: '2026-12-05T10:00:00.000Z',
      application: {
        studentIds: ['2310101', '2310102'],
        captainDiscord: 'capone',
      },
      activeMemberCount: 2,
      members: [
        {
          userId: 1,
          role: 'CAPTAIN',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [],
          hasActiveProfile: true,
          profile: {
            gameRating: 65,
            gameRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
            systemRating: 67,
            systemRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
            currentRank: { id: 18, name: 'Emerald III', sortOrder: 18, rankScore: 66 },
            rankPoints: 30,
            rankSeason: '2026 S2',
            rankUpdatedAt: '2026-12-05T00:00:00.000Z',
            yearsPlaying: 3,
            matchesPlayed: 800,
            winRate: 53,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 8,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 9,
            latestVerifiedMatchAt: '2026-12-05T00:00:00.000Z',
          },
        },
        {
          userId: 2,
          role: 'MEMBER',
          accountStatus: 'ACTIVE',
          accountRole: 'PLAYER',
          otherActiveCategoriesInSameTournament: [],
          hasActiveProfile: true,
          profile: {
            gameRating: 64,
            gameRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
            systemRating: 66,
            systemRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
            currentRank: { id: 18, name: 'Emerald III', sortOrder: 18, rankScore: 66 },
            rankPoints: 20,
            rankSeason: '2026 S2',
            rankUpdatedAt: '2026-12-05T00:00:00.000Z',
            yearsPlaying: 3,
            matchesPlayed: 800,
            winRate: 52,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 6,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 7,
            latestVerifiedMatchAt: '2026-12-05T00:00:00.000Z',
          },
        },
      ],
    };

    const driftedTeam: Ai002PendingRegistrationInput = {
      ...validTeam,
      registrationId: 910599,
      teamId: 910399,
      teamName: 'Drifted Squad',
      members: [
        { ...validTeam.members[0], userId: 3 },
        {
          ...validTeam.members[1],
          userId: 4,
          hasActiveProfile: false,
          profile: null,
        },
      ],
    };

    const input = createBaseCategoryInput([driftedTeam, validTeam]);
    const result = await handler.execute(input, {
      requestId: 'req-cat-2',
      taskCode: AI002_TASK_CODE,
      contractVersion: AI002_CONTRACT_VERSION,
    });

    expect(result.rankedRegistrations[0].registrationId).toBe(910501);
    expect(result.rankedRegistrations[0].recommendation).toBe('APPROVE');
    expect(result.rankedRegistrations[1].registrationId).toBe(910599);
    expect(result.rankedRegistrations[1].recommendation).toBe('REJECT');
    expect(result.rejectCount).toBe(1);
  });
});
