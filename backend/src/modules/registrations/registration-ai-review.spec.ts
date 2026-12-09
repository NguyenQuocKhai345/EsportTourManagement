import { BadGatewayException } from '@nestjs/common';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  TooManyRequestsException,
} from '../../format-response/errors/error';
import {
  ParticipationType,
  RatingSource,
  RegistrationStatus,
  Role,
  TeamStatus,
  TournamentStatus,
  UserStatus,
} from '../../generated/prisma/enums';
import {
  humanizeMemberReferences,
  RegistrationAiReviewService,
  sanitizeRegistrationApplication,
} from './registration-ai-review.service';
import { TeamsService } from '../teams/teams.service';

describe('RegistrationAiReviewService (Category-level AI002 Phase 1)', () => {
  function buildMockPrisma(overrides?: {
    organizerId?: number;
    maxTeams?: number | null;
    acceptedTeamsCount?: number;
    pendingEmpty?: boolean;
  }) {
    const categoryRecord = {
      id: 910101,
      name: 'LoL Sinh viên',
      participationType: ParticipationType.TEAM,
      minPlayers: 2,
      maxPlayers: 5,
      maxTeams: overrides?.maxTeams === undefined ? 3 : overrides.maxTeams,
      eligibilityNotes: 'Cần MSSV và Discord',
      tournament: {
        id: 910001,
        name: 'ETM Student Championship 2026',
        organizerId: overrides?.organizerId ?? 900002,
        status: TournamentStatus.REGISTRATION_OPEN,
        generalRules: 'Khai báo trung thực.',
      },
      game: {
        id: 1,
        name: 'League of Legends',
        slug: 'league-of-legends',
        participationType: ParticipationType.TEAM,
      },
      rankMin: {
        id: 10,
        name: 'Gold IV',
        tier: 'Gold',
        sortOrder: 10,
        rankScore: 40,
      },
      rankMax: {
        id: 25,
        name: 'Master',
        tier: 'Master',
        sortOrder: 25,
        rankScore: 88,
      },
      eligibilityRules: [
        {
          id: 910201,
          name: 'Tư cách sinh viên',
          description: 'Cung cấp MSSV.',
          isRequired: true,
          sortOrder: 1,
        },
      ],
    };

    const acceptedTeams = Array.from(
      { length: overrides?.acceptedTeamsCount ?? 1 },
      (_, idx) => ({
        id: 910300 - idx,
        members: [{ userId: 910010 }],
      }),
    );

    const pendingRegistrations = overrides?.pendingEmpty
      ? []
      : [
          {
            id: 910501,
            teamId: 910301,
            status: RegistrationStatus.PENDING,
            submittedAt: new Date('2026-12-06T10:00:00.000Z'),
            application: {
              studentIds: ['2310101', '2310102'],
              captainDiscord: 'capone',
            },
            team: {
              id: 910301,
              name: 'AI002 Clean Squad',
              tag: 'CLN',
              status: TeamStatus.PENDING,
              captainId: 900003,
              members: [
                {
                  userId: 900003,
                  role: 'CAPTAIN',
                  user: {
                    id: 900003,
                    name: 'Người chơi 1',
                    role: Role.PLAYER,
                    status: UserStatus.ACTIVE,
                  },
                },
                {
                  userId: 900004,
                  role: 'MEMBER',
                  user: {
                    id: 900004,
                    name: 'Người chơi 2',
                    role: Role.PLAYER,
                    status: UserStatus.ACTIVE,
                  },
                },
              ],
            },
          },
          {
            id: 910504,
            teamId: 910304,
            status: RegistrationStatus.PENDING,
            submittedAt: new Date('2026-12-08T10:00:00.000Z'),
            application: {
              studentIds: ['2110303'],
              contactNote: 'Email captain.demo@example.com hoặc 0912345678',
            },
            team: {
              id: 910304,
              name: 'AI002 Risk Signal Squad',
              tag: 'RSK',
              status: TeamStatus.PENDING,
              captainId: 900005,
              members: [
                {
                  userId: 900005,
                  role: 'CAPTAIN',
                  user: {
                    id: 900005,
                    name: 'Người chơi 3',
                    role: Role.PLAYER,
                    status: UserStatus.ACTIVE,
                  },
                },
                {
                  userId: 900007,
                  role: 'MEMBER',
                  user: {
                    id: 900007,
                    name: 'Người chơi 5',
                    role: Role.PLAYER,
                    status: UserStatus.ACTIVE,
                  },
                },
              ],
            },
          },
        ];

    let reviewCounter = 800;
    const createReviewMock = jest.fn().mockImplementation(async ({ data }) => ({
      id: ++reviewCounter,
      ...data,
      createdAt: new Date('2026-12-09T12:00:00.000Z'),
    }));
    const auditLogCreateMock = jest.fn().mockResolvedValue({ id: 1 });
    const registrationUpdateMock = jest.fn();
    const teamUpdateMock = jest.fn();

    const prismaClient = {
      category: {
        findUnique: jest.fn().mockResolvedValue(categoryRecord),
      },
      team: {
        findMany: jest.fn().mockResolvedValue(acceptedTeams),
        update: teamUpdateMock,
      },
      registration: {
        findMany: jest.fn().mockResolvedValue(pendingRegistrations),
        update: registrationUpdateMock,
      },
      ruleDocument: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 910251,
            categoryId: null,
            title: 'Điều lệ chung',
            mimeType: 'application/pdf',
            isProcessed: true,
            chunks: [
              {
                id: 910261,
                chunkIndex: 0,
                pageNumber: 1,
                content: 'Điều 3 - Tiêu chí xét duyệt.',
              },
            ],
          },
        ]),
      },
      playerRating: {
        findMany: jest.fn().mockResolvedValue([
          {
            userId: 910010,
            gameRating: 66,
            gameRatingUpdatedAt: new Date('2026-12-01T00:00:00.000Z'),
            systemRating: 68,
            systemRatingUpdatedAt: new Date('2026-12-04T00:00:00.000Z'),
            currentRank: {
              id: 19,
              name: 'Emerald II',
              tier: 'Emerald',
              sortOrder: 19,
              rankScore: 68,
              isActive: true,
            },
            rankPoints: 40,
            rankSeason: '2026 S2',
            rankUpdatedAt: new Date('2026-12-01T00:00:00.000Z'),
            yearsPlaying: 3.5,
            matchesPlayed: 880,
            winRate: 53.5,
            history: [
              {
                source: RatingSource.MATCH_RESULT,
                createdAt: new Date('2026-12-04T00:00:00.000Z'),
              },
            ],
          },
        ]),
      },
      teamMember: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      registrationAIReview: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn().mockImplementation(async (callback: any) =>
        callback({
          registrationAIReview: { create: createReviewMock },
          auditLog: { create: auditLogCreateMock },
        }),
      ),
    };

    return {
      prisma: { client: prismaClient } as any,
      createReviewMock,
      auditLogCreateMock,
      registrationUpdateMock,
      teamUpdateMock,
    };
  }

  it('redacts emails and phones recursively inside application JSON', () => {
    const sanitized = sanitizeRegistrationApplication({
      note: 'Email a.b@example.com hoặc +84 912 345 678',
      nested: { phone: '0987654321' },
    });
    expect(sanitized).toEqual({
      note: 'Email [redacted-email] hoặc [redacted-phone]',
      nested: { phone: '[redacted-phone]' },
    });
  });

  it('humanizes member userId references back to display names on Backend side', () => {
    expect(
      humanizeMemberReferences('Thành viên #900007 lệch điểm.', [
        { id: 900007, name: 'Người chơi 5' },
      ]),
    ).toBe('Thành viên Người chơi 5 lệch điểm.');
  });

  it('rejects PLAYER and non-owner BTC with 403, full category with 409, and empty pending list with 400', async () => {
    const aiClient = { executeTask: jest.fn() } as any;

    const { prisma: p1 } = buildMockPrisma({ organizerId: 900002 });
    const s1 = new RegistrationAiReviewService(p1, aiClient);
    await expect(
      s1.reviewCategoryPendingRegistrations(910101, {
        id: 900003,
        role: Role.PLAYER,
        status: UserStatus.ACTIVE,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      s1.reviewCategoryPendingRegistrations(910101, {
        id: 999999,
        role: Role.BTC,
        status: UserStatus.ACTIVE,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const { prisma: p2 } = buildMockPrisma({ maxTeams: 2, acceptedTeamsCount: 2 });
    const s2 = new RegistrationAiReviewService(p2, aiClient);
    await expect(
      s2.reviewCategoryPendingRegistrations(910101, {
        id: 900002,
        role: Role.BTC,
        status: UserStatus.ACTIVE,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const { prisma: p3 } = buildMockPrisma({ pendingEmpty: true });
    const s3 = new RegistrationAiReviewService(p3, aiClient);
    await expect(
      s3.reviewCategoryPendingRegistrations(910101, {
        id: 900002,
        role: Role.BTC,
        status: UserStatus.ACTIVE,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('strips PII, sends accepted benchmark & RuleDocuments, saves one RegistrationAIReview per pending team, and never auto-approves', async () => {
    const {
      prisma,
      createReviewMock,
      auditLogCreateMock,
      registrationUpdateMock,
      teamUpdateMock,
    } = buildMockPrisma();

    const aiClient = {
      executeTask: jest.fn().mockResolvedValue({
        requestId: 'req-cat-uuid',
        taskCode: 'AI002',
        contractVersion: '1.0',
        status: 'COMPLETED',
        execution: {
          service: 'gametour-ai-service',
          handler: 'Ai002RegistrationReviewHandler',
          provider: 'rule-based-baseline',
          model: 'ai002-deterministic-v1',
          durationMs: 14,
        },
        result: {
          evaluatedAt: '2026-12-09T12:00:00.000Z',
          evaluationMode: 'RULE_BASED_BASELINE',
          summary: 'Đã xếp hạng 2 đội chờ duyệt.',
          remainingSlots: 2,
          recommendedApproveCount: 1,
          reviewCount: 1,
          rejectCount: 0,
          ruleDocumentReferences: [
            {
              documentId: 910251,
              scope: 'TOURNAMENT_GENERAL',
              title: 'Điều lệ chung',
              chunkId: 910261,
              pageNumber: 1,
              status: 'NEEDS_MANUAL_CHECK',
              note: 'Trích thể lệ.',
            },
          ],
          rankedRegistrations: [
            {
              registrationId: 910501,
              teamId: 910301,
              rank: 1,
              fitScore: 91.5,
              recommendation: 'APPROVE',
              confidence: 0.88,
              confidenceLevel: 'HIGH',
              reason: 'Đội AI002 Clean Squad phù hợp nhất.',
              strengths: ['Đủ MSSV và Discord.'],
              risks: [],
              suggestedActionsForBtc: ['Có thể phê duyệt.'],
              componentBreakdown: {
                eligibilityAndRuleFit: 93,
                ratingReliabilityFit: 92,
                categorySkillBalanceFit: 88,
                operationalReadinessFit: 100,
              },
              eligibilityRuleChecks: [
                {
                  ruleId: 910201,
                  ruleName: 'Tư cách sinh viên',
                  isRequired: true,
                  status: 'PASS',
                  detail: 'Đủ 2/2 MSSV.',
                  evidenceFromApplication: '["2310101","2310102"]',
                },
              ],
              memberAssessments: [
                {
                  userId: 900003,
                  role: 'CAPTAIN',
                  eligibilityStatus: 'PASS',
                  confidence: 0.9,
                  confidenceLevel: 'HIGH',
                  preferredRatingSource: 'BALANCED',
                  currentRankName: 'Diamond III',
                  ratingAssessment: {
                    gameRating: 67,
                    gameRatingAgeDays: 6,
                    gameRatingFreshness: 'FRESH',
                    systemRating: 70,
                    verifiedMatchCount: 8,
                    latestVerifiedMatchAgeDays: 4,
                    systemRatingEvidenceLevel: 'STRONG',
                    ratingGap: 3,
                    explanation: 'Cân bằng.',
                  },
                  warnings: [],
                },
                {
                  userId: 900004,
                  role: 'MEMBER',
                  eligibilityStatus: 'PASS',
                  confidence: 0.86,
                  confidenceLevel: 'HIGH',
                  preferredRatingSource: 'SYSTEM_RATING',
                  currentRankName: 'Emerald III',
                  ratingAssessment: {
                    gameRating: 62,
                    gameRatingAgeDays: 19,
                    gameRatingFreshness: 'FRESH',
                    systemRating: 69,
                    verifiedMatchCount: 10,
                    latestVerifiedMatchAgeDays: 3,
                    systemRatingEvidenceLevel: 'STRONG',
                    ratingGap: 7,
                    explanation: 'Mạnh.',
                  },
                  warnings: [],
                },
              ],
            },
            {
              registrationId: 910504,
              teamId: 910304,
              rank: 2,
              fitScore: 58.2,
              recommendation: 'REVIEW',
              confidence: 0.55,
              confidenceLevel: 'MEDIUM',
              reason: 'Thành viên #900007 có chênh lệch lớn giữa 2 nguồn rating.',
              strengths: [],
              risks: ['Thành viên #900007 lệch 27 điểm.'],
              suggestedActionsForBtc: ['Kiểm tra thành viên #900007.'],
              componentBreakdown: {
                eligibilityAndRuleFit: 40,
                ratingReliabilityFit: 52,
                categorySkillBalanceFit: 70,
                operationalReadinessFit: 100,
              },
              eligibilityRuleChecks: [
                {
                  ruleId: 910201,
                  ruleName: 'Tư cách sinh viên',
                  isRequired: true,
                  status: 'WARNING',
                  detail: 'Thiếu 1 MSSV.',
                  evidenceFromApplication: '["2110303"]',
                },
              ],
              memberAssessments: [
                {
                  userId: 900005,
                  role: 'CAPTAIN',
                  eligibilityStatus: 'WARNING',
                  confidence: 0.3,
                  confidenceLevel: 'LOW',
                  preferredRatingSource: 'GAME_RATING',
                  currentRankName: 'Diamond I',
                  ratingAssessment: {
                    gameRating: 75,
                    gameRatingAgeDays: 160,
                    gameRatingFreshness: 'STALE',
                    systemRating: 68,
                    verifiedMatchCount: 0,
                    latestVerifiedMatchAgeDays: null,
                    systemRatingEvidenceLevel: 'NONE',
                    ratingGap: 7,
                    explanation: 'Cũ.',
                  },
                  warnings: ['Cũ.'],
                },
                {
                  userId: 900007,
                  role: 'MEMBER',
                  eligibilityStatus: 'WARNING',
                  confidence: 0.72,
                  confidenceLevel: 'MEDIUM',
                  preferredRatingSource: 'BALANCED',
                  currentRankName: 'Master',
                  ratingAssessment: {
                    gameRating: 82,
                    gameRatingAgeDays: 5,
                    gameRatingFreshness: 'FRESH',
                    systemRating: 55,
                    verifiedMatchCount: 8,
                    latestVerifiedMatchAgeDays: 4,
                    systemRatingEvidenceLevel: 'STRONG',
                    ratingGap: 27,
                    explanation: 'Lệch lớn.',
                  },
                  warnings: ['Lệch lớn.'],
                },
              ],
            },
          ],
        },
      }),
    } as any;

    const service = new RegistrationAiReviewService(prisma, aiClient);
    const response = await service.reviewCategoryPendingRegistrations(910101, {
      id: 900002,
      role: Role.BTC,
      status: UserStatus.ACTIVE,
    });

    const sentPayload = aiClient.executeTask.mock.calls[0][0].input;
    const serialized = JSON.stringify(sentPayload);
    expect(serialized).not.toContain('Người chơi 1');
    expect(serialized).not.toContain('captain.demo@example.com');
    expect(serialized).not.toContain('0912345678');
    expect(serialized).toContain('[redacted-email]');
    expect(serialized).toContain('[redacted-phone]');
    expect(sentPayload.acceptedRosterBenchmark.acceptedTeamCount).toBe(1);
    expect(sentPayload.ruleDocuments).toHaveLength(1);

    expect(createReviewMock).toHaveBeenCalledTimes(2);
    expect(auditLogCreateMock).toHaveBeenCalledTimes(1);
    expect(registrationUpdateMock).not.toHaveBeenCalled();
    expect(teamUpdateMock).not.toHaveBeenCalled();

    expect(response.items).toHaveLength(2);
    expect(response.items[0].rank).toBe(1);
    expect(response.items[0].recommendation).toBe('APPROVE');
    expect(response.items[1].reason).toContain('Người chơi 5');
    expect(response.items[1].memberAssessments[1].member).toEqual({
      id: 900007,
      name: 'Người chơi 5',
    });
  });

  it('throws 502 and does not persist when AI Service returns malformed AI002 output', async () => {
    const { prisma, createReviewMock } = buildMockPrisma();
    const aiClient = {
      executeTask: jest.fn().mockResolvedValue({
        requestId: 'req-bad',
        taskCode: 'AI002',
        contractVersion: '1.0',
        status: 'COMPLETED',
        execution: {
          service: 'gametour-ai-service',
          handler: 'Ai002RegistrationReviewHandler',
          provider: 'rule-based-baseline',
          model: 'ai002-deterministic-v1',
          durationMs: 5,
        },
        result: { summary: 'broken' },
      }),
    } as any;

    const service = new RegistrationAiReviewService(prisma, aiClient);
    await expect(
      service.reviewCategoryPendingRegistrations(910101, {
        id: 900002,
        role: Role.BTC,
        status: UserStatus.ACTIVE,
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(createReviewMock).not.toHaveBeenCalled();
  });

  it('enforces per-category cooldown (429) and max pending registrations limit (400)', async () => {
    const aiClient = { executeTask: jest.fn() } as any;
    const { prisma } = buildMockPrisma();
    prisma.client.registrationAIReview.findFirst.mockResolvedValueOnce({
      id: 999,
      createdAt: new Date(Date.now() - 5000), // 5 seconds ago (< 30s default)
    });

    const serviceWithCooldown = new RegistrationAiReviewService(
      prisma,
      aiClient,
    );
    await expect(
      serviceWithCooldown.reviewCategoryPendingRegistrations(910101, {
        id: 900002,
        role: Role.BTC,
        status: UserStatus.ACTIVE,
      }),
    ).rejects.toBeInstanceOf(TooManyRequestsException);

    // Disable cooldown, set AI002_MAX_REGISTRATIONS = 1 while there are 2 pending registrations -> 400
    const mockConfig = {
      get: (key: string) => {
        if (key === 'AI002_COOLDOWN_SECONDS') return '0';
        if (key === 'AI002_MAX_REGISTRATIONS') return '1';
        return undefined;
      },
    } as any;
    const serviceWithCap = new RegistrationAiReviewService(
      prisma,
      aiClient,
      mockConfig,
    );
    await expect(
      serviceWithCap.reviewCategoryPendingRegistrations(910101, {
        id: 900002,
        role: Role.BTC,
        status: UserStatus.ACTIVE,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists category review runs grouped by requestId, computes all staleReasons, and returns 404 on unknown/cross-category requestId', async () => {
    const aiClient = { executeTask: jest.fn() } as any;
    const runTime = new Date('2026-12-09T10:00:00.000Z');
    const laterTime = new Date('2026-12-09T11:00:00.000Z');

    const { prisma } = buildMockPrisma();
    prisma.client.category.findUnique.mockResolvedValue({
      id: 910101,
      name: 'LoL Sinh viên',
      participationType: ParticipationType.TEAM,
      maxTeams: 4, // changed from snapshot maxTeams: 3 -> CATEGORY_QUOTA_CHANGED
      updatedAt: laterTime, // changed after runTime -> CATEGORY_RULES_CHANGED
      tournament: {
        id: 910001,
        name: 'ETM Demo',
        organizerId: 900002,
        status: TournamentStatus.REGISTRATION_OPEN,
      },
      game: { id: 1, name: 'League of Legends', slug: 'league-of-legends' },
      eligibilityRules: [],
    });

    const historicalReviews = [
      {
        id: 801,
        registrationId: 910501,
        requestId: 'req-run-1',
        provider: 'groq',
        modelName: 'openai/gpt-oss-120b',
        recommendation: 'APPROVE',
        confidence: 0.9,
        summary: 'Đội #1 phù hợp nhất.',
        createdAt: runTime,
        requestedBy: { id: 900002, name: 'Ban tổ chức' },
        findings: {
          rank: 1,
          fitScore: 92,
          strengths: ['Đủ hồ sơ'],
          risks: [],
          suggestedActionsForBtc: [],
          eligibilityRuleChecks: [],
          ruleDocumentReferences: [],
          memberAssessments: [{ userId: 900003 }],
        },
        metadata: {
          categorySummary: 'Tóm tắt run 1.',
          evaluationMode: 'HYBRID_LLM',
          fallbackUsed: true,
          primaryProvider: 'gemini',
          snapshot: {
            acceptedTeamsCount: 1,
            maxTeams: 3,
            pendingRegistrationIds: [910501],
            activeMemberUserIds: [900003, 900004],
          },
        },
        registration: {
          id: 910501,
          teamId: 910301,
          status: RegistrationStatus.APPROVED, // changed from PENDING -> PENDING_REGISTRATIONS_CHANGED
          submittedAt: new Date('2026-12-05T10:00:00.000Z'),
          updatedAt: laterTime, // changed after runTime -> APPLICATIONS_UPDATED
          team: {
            id: 910301,
            name: 'AI002 Clean Squad',
            tag: 'CLN',
            status: TeamStatus.ACCEPTED,
            members: [
              { userId: 900003, user: { id: 900003, name: 'Người chơi 1' } },
            ],
          },
        },
      },
    ];

    prisma.client.registrationAIReview.findMany
      .mockResolvedValueOnce(historicalReviews) // listCategoryReviewRuns
      .mockResolvedValueOnce(historicalReviews) // getCategoryReviewRunByRequestId (hit)
      .mockResolvedValueOnce([]); // getCategoryReviewRunByRequestId (miss -> 404)

    prisma.client.registration.findMany.mockResolvedValue([]); // 0 pending now
    prisma.client.team.count = jest.fn().mockResolvedValue(2); // accepted changed from 1 to 2
    prisma.client.teamMember.findMany.mockResolvedValue([
      { teamId: 910301, userId: 900003 }, // roster changed (lost 900004) -> ROSTER_CHANGED
    ]);
    prisma.client.playerRating.findMany.mockResolvedValue([
      { userId: 900003, updatedAt: laterTime }, // profile updated -> PROFILES_UPDATED
    ]);
    prisma.client.ruleDocument.findMany.mockResolvedValue([
      { updatedAt: laterTime },
    ]);
    prisma.client.user = { findMany: jest.fn().mockResolvedValue([]) };

    const service = new RegistrationAiReviewService(prisma, aiClient);
    const listResult = await service.listCategoryReviewRuns(
      910101,
      { id: 900002, role: Role.BTC, status: UserStatus.ACTIVE },
      { page: 1, limit: 10 },
    );

    expect(listResult.total).toBe(1);
    expect(listResult.items[0].requestId).toBe('req-run-1');
    expect(listResult.items[0].isStale).toBe(true);
    expect(listResult.items[0].staleReasons).toEqual(
      expect.arrayContaining([
        'PENDING_REGISTRATIONS_CHANGED',
        'CATEGORY_QUOTA_CHANGED',
        'ROSTER_CHANGED',
        'PROFILES_UPDATED',
        'CATEGORY_RULES_CHANGED',
        'APPLICATIONS_UPDATED',
      ]),
    );

    const detailResult = await service.getCategoryReviewRunByRequestId(
      910101,
      'req-run-1',
      { id: 900002, role: Role.BTC, status: UserStatus.ACTIVE },
    );
    expect(detailResult.requestId).toBe('req-run-1');
    expect(detailResult.isStale).toBe(true);
    expect(detailResult.items[0].registrationStatus).toBe(
      RegistrationStatus.APPROVED,
    );

    await expect(
      service.getCategoryReviewRunByRequestId(
        910101,
        'other-category-req',
        { id: 900002, role: Role.BTC, status: UserStatus.ACTIVE },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('TeamsService upfront category rank/profile validation', () => {
  it('blocks submitJoinRequest immediately when player rank is outside category rankMin..rankMax', async () => {
    const tx = {
      team: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ id: 910301, categoryId: 910101 })
          .mockResolvedValueOnce({
            id: 910301,
            categoryId: 910101,
            status: TeamStatus.DRAFT,
            category: {
              gameId: 1,
              participationType: ParticipationType.TEAM,
              game: { id: 1, name: 'League of Legends' },
              rankMin: { id: 10, name: 'Gold IV', sortOrder: 10 },
              rankMax: { id: 25, name: 'Master', sortOrder: 25 },
              tournament: { status: TournamentStatus.REGISTRATION_OPEN },
            },
          }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 900008,
          role: Role.PLAYER,
          status: UserStatus.ACTIVE,
        }),
      },
      playerRating: {
        findMany: jest.fn().mockResolvedValue([
          {
            userId: 900008,
            currentRank: {
              name: 'Grandmaster',
              sortOrder: 26, // exceeds Master (25)
              isActive: true,
            },
          },
        ]),
      },
    };
    const prisma = {
      client: {
        $transaction: jest.fn().mockImplementation((cb: any) => cb(tx)),
      },
    } as any;

    const teamsService = new TeamsService(prisma);
    await expect(
      teamsService.submitJoinRequest(
        910301,
        { id: 900008, role: Role.PLAYER, status: UserStatus.ACTIVE },
        { message: 'Xin gia nhập' },
      ),
    ).rejects.toThrow(/không nằm trong khoảng cho phép của hạng mục/);
  });
});
