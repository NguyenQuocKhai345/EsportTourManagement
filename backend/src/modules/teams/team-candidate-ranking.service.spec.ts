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
  Role,
  TeamJoinRequestStatus,
  TeamStatus,
  UserStatus,
} from '../../generated/prisma/enums';
import { Ai001CandidateRankingHandler } from '../../ai-service/tasks/ai001/ai001-candidate-ranking.handler';
import {
  humanizeSummaryWithCandidateNames,
  sanitizeCandidateMessage,
  TeamCandidateRankingService,
} from './team-candidate-ranking.service';

describe('TeamCandidateRankingService', () => {
  const captainActor = {
    id: 1,
    role: Role.PLAYER,
    status: UserStatus.ACTIVE,
  };

  function makeTeamFixture(overrides?: Partial<any>) {
    return {
      id: 50,
      name: 'Alpha Squad',
      status: TeamStatus.DRAFT,
      captainId: 1,
      category: {
        id: 12,
        name: 'VALORANT Team',
        participationType: ParticipationType.TEAM,
        minPlayers: 5,
        maxPlayers: 6,
        eligibilityNotes: null,
        game: {
          id: 3,
          name: 'VALORANT',
          slug: 'valorant',
          participationType: ParticipationType.TEAM,
        },
        rankMin: { id: 1, name: 'Vàng 1', tier: 'Vàng', sortOrder: 10, rankScore: 45 },
        rankMax: { id: 2, name: 'Bất Tử 1', tier: 'Bất Tử', sortOrder: 24, rankScore: 88 },
        eligibilityRules: [],
      },
      members: [{ userId: 1 }, { userId: 2 }],
      ...overrides,
    };
  }

  function makePrismaMock() {
    const tx = {
      aICandidateRankingRun: {
        create: jest.fn(),
      },
    };
    const client = {
      team: { findUnique: jest.fn() },
      teamJoinRequest: { findMany: jest.fn() },
      playerRating: { findMany: jest.fn() },
      aICandidateRankingRun: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn((arg: any) =>
        typeof arg === 'function' ? arg(tx) : Promise.all(arg),
      ),
    };
    return { prisma: { client } as any, client, tx };
  }

  it('sanitizes obvious emails and phone numbers in join messages', () => {
    expect(
      sanitizeCandidateMessage(
        'Mình main Duelist, liên hệ 0912345678 hoặc player@example.com nhé',
      ),
    ).toBe('Mình main Duelist, liên hệ [redacted-phone] hoặc [redacted-email] nhé');
  });

  it('replaces raw joinRequestId references in LLM summary with candidate names on Backend side', () => {
    expect(
      humanizeSummaryWithCandidateNames(
        'Trong 2 ứng viên, ứng viên 901122 đứng đầu, theo sau là #901120.',
        [
          { joinRequestId: 901122, name: 'Người chơi 2' },
          { joinRequestId: 901120, name: 'Người chơi 3' },
        ],
      ),
    ).toBe('Trong 2 ứng viên, Người chơi 2 đứng đầu, theo sau là Người chơi 3.');
  });

  it('rejects non-captain, SOLO category, non-DRAFT team, and empty pending requests', async () => {
    const { prisma, client } = makePrismaMock();
    const aiClient = { executeTask: jest.fn() } as any;
    const service = new TeamCandidateRankingService(prisma, aiClient);

    client.team.findUnique.mockResolvedValueOnce(null);
    await expect(service.rankPendingCandidates(50, captainActor)).rejects.toThrow(
      NotFoundException,
    );

    client.team.findUnique.mockResolvedValueOnce(makeTeamFixture({ captainId: 99 }));
    await expect(service.rankPendingCandidates(50, captainActor)).rejects.toThrow(
      ForbiddenException,
    );

    client.team.findUnique.mockResolvedValueOnce(
      makeTeamFixture({
        category: {
          ...makeTeamFixture().category,
          participationType: ParticipationType.SOLO,
        },
      }),
    );
    await expect(service.rankPendingCandidates(50, captainActor)).rejects.toThrow(
      BadRequestException,
    );

    client.team.findUnique.mockResolvedValueOnce(
      makeTeamFixture({ status: TeamStatus.PENDING }),
    );
    await expect(service.rankPendingCandidates(50, captainActor)).rejects.toThrow(
      ConflictException,
    );

    client.team.findUnique.mockResolvedValueOnce(makeTeamFixture());
    client.teamJoinRequest.findMany.mockResolvedValueOnce([]);
    await expect(service.rankPendingCandidates(50, captainActor)).rejects.toThrow(
      BadRequestException,
    );
    expect(aiClient.executeTask).not.toHaveBeenCalled();
  });

  it('strips PII, executes AI001, persists run & structured items, and returns captain-friendly response', async () => {
    const { prisma, client, tx } = makePrismaMock();
    const realHandler = new Ai001CandidateRankingHandler();
    const aiClient = {
      executeTask: jest.fn(async (req: any) => ({
        requestId: req.requestId,
        taskCode: req.taskCode,
        contractVersion: req.contractVersion,
        status: 'COMPLETED',
        result: await realHandler.execute(req.input, {
          requestId: req.requestId,
          taskCode: req.taskCode,
          contractVersion: req.contractVersion,
        }),
        execution: {
          service: 'gametour-ai-service',
          handler: realHandler.constructor.name,
          provider: realHandler.provider,
          model: realHandler.model,
          durationMs: 12,
        },
      })),
    } as any;

    client.team.findUnique.mockResolvedValue(makeTeamFixture());
    client.teamJoinRequest.findMany.mockResolvedValue([
      {
        id: 301,
        userId: 10,
        message: 'Main Controller, alo 0987654321',
        status: TeamJoinRequestStatus.PENDING,
        createdAt: new Date('2026-12-06T09:00:00.000Z'),
        user: { id: 10, name: 'Nguyen Van A' },
      },
      {
        id: 302,
        userId: 11,
        message: 'Xin vao doi thu suc',
        status: TeamJoinRequestStatus.PENDING,
        createdAt: new Date('2026-12-06T10:00:00.000Z'),
        user: { id: 11, name: 'Tran Thi B' },
      },
    ]);
    client.playerRating.findMany.mockResolvedValue([
      {
        id: 1,
        userId: 1,
        gameRating: 75,
        gameRatingUpdatedAt: new Date('2026-12-01T00:00:00.000Z'),
        systemRating: 76,
        systemRatingUpdatedAt: new Date('2026-12-02T00:00:00.000Z'),
        rankPoints: 40,
        rankSeason: 'E9A3',
        rankUpdatedAt: new Date('2026-12-01T00:00:00.000Z'),
        yearsPlaying: 3,
        matchesPlayed: 500,
        winRate: 52,
        currentRank: { id: 18, name: 'Kim Cương 2', tier: 'Kim Cương', sortOrder: 18, rankScore: 74 },
        history: [],
      },
      {
        id: 2,
        userId: 10,
        gameRating: 77,
        gameRatingUpdatedAt: new Date('2026-12-05T00:00:00.000Z'),
        systemRating: 78,
        systemRatingUpdatedAt: new Date('2026-12-05T00:00:00.000Z'),
        rankPoints: 60,
        rankSeason: 'E9A3',
        rankUpdatedAt: new Date('2026-12-05T00:00:00.000Z'),
        yearsPlaying: 3,
        matchesPlayed: 700,
        winRate: 55,
        currentRank: { id: 19, name: 'Kim Cương 3', tier: 'Kim Cương', sortOrder: 19, rankScore: 78 },
        history: [
          { source: RatingSource.MATCH_RESULT, createdAt: new Date('2026-12-04T00:00:00.000Z') },
          { source: RatingSource.MATCH_RESULT, createdAt: new Date('2026-12-03T00:00:00.000Z') },
          { source: RatingSource.MATCH_RESULT, createdAt: new Date('2026-12-02T00:00:00.000Z') },
          { source: RatingSource.USER_PROVIDED, createdAt: new Date('2026-11-01T00:00:00.000Z') },
        ],
      },
      // userId 11 intentionally has NO PlayerRating (missing profile)
    ]);

    tx.aICandidateRankingRun.create.mockResolvedValue({
      id: 777,
      teamId: 50,
      requestId: 'req-uuid',
      contractVersion: '1.0',
      provider: 'rule-based-baseline',
      modelName: 'ai001-deterministic-v1',
      createdAt: new Date('2026-12-07T12:00:00.000Z'),
    });

    const service = new TeamCandidateRankingService(prisma, aiClient);
    const response = await service.rankPendingCandidates(50, captainActor);

    // Ensure PII was NOT sent to AI Service
    const sentPayload = JSON.stringify(aiClient.executeTask.mock.calls[0][0]);
    expect(sentPayload).not.toContain('Nguyen Van A');
    expect(sentPayload).not.toContain('Tran Thi B');
    expect(sentPayload).not.toContain('0987654321');
    expect(sentPayload).toContain('[redacted-phone]');

    // Ensure structured run + items were saved in transaction
    expect(tx.aICandidateRankingRun.create).toHaveBeenCalledTimes(1);
    const persisted = tx.aICandidateRankingRun.create.mock.calls[0][0].data;
    expect(persisted.provider).toBe('rule-based-baseline');
    expect(persisted.items.create).toHaveLength(2);
    expect(persisted.items.create[0].confidence).toBeGreaterThan(0.5);
    expect(persisted.items.create[1].preferredRatingSource).toBe('INSUFFICIENT_DATA');

    // Ensure response re-attaches candidate display info for Captain
    expect(response.runId).toBe(777);
    expect(response.missingProfileCount).toBe(1);
    expect(response.items[0].candidate).toEqual({ id: 10, name: 'Nguyen Van A' });
    expect(response.items[0].rank).toBe(1);
    expect(response.items[1].candidate).toEqual({ id: 11, name: 'Tran Thi B' });
    expect(response.items[1].profileActionNotice).toContain(
      'Ứng viên hiện chưa có profile đang hoạt động cho tựa game VALORANT',
    );
  });

  it('throws 502 and skips persistence when AI001 returns mismatched joinRequestIds', async () => {
    const { prisma, client, tx } = makePrismaMock();
    const aiClient = {
      executeTask: jest.fn().mockResolvedValue({
        requestId: 'req-bad',
        taskCode: 'AI001',
        contractVersion: '1.0',
        status: 'COMPLETED',
        result: {
          evaluatedAt: '2026-12-07T12:00:00.000Z',
          evaluationMode: 'RULE_BASED_BASELINE',
          summary: 'bad',
          missingProfileCount: 0,
          rankedCandidates: [
            {
              joinRequestId: 999999, // Hallucinated ID
              rank: 1,
              score: 90,
              confidence: 0.9,
              confidenceLevel: 'HIGH',
              preferredRatingSource: 'GAME_RATING',
              eligibilityStatus: 'ELIGIBLE',
              profileActionNotice: null,
              reason: 'Hallucinated',
              strengths: [],
              risks: [],
              ratingAssessment: {} as any,
              componentBreakdown: {} as any,
            },
          ],
        },
        execution: {
          service: 'gametour-ai-service',
          handler: 'Ai001CandidateRankingHandler',
          provider: 'rule-based-baseline',
          model: 'ai001-deterministic-v1',
          durationMs: 5,
        },
      }),
    } as any;

    client.team.findUnique.mockResolvedValue(makeTeamFixture());
    client.teamJoinRequest.findMany.mockResolvedValue([
      {
        id: 301,
        userId: 10,
        message: null,
        status: TeamJoinRequestStatus.PENDING,
        createdAt: new Date('2026-12-06T09:00:00.000Z'),
        user: { id: 10, name: 'Nguyen Van A' },
      },
    ]);
    client.playerRating.findMany.mockResolvedValue([]);

    const service = new TeamCandidateRankingService(prisma, aiClient);
    await expect(service.rankPendingCandidates(50, captainActor)).rejects.toThrow(
      BadGatewayException,
    );
    expect(tx.aICandidateRankingRun.create).not.toHaveBeenCalled();
  });

  it('enforces per-team cooldown (429) and max candidate limit (400)', async () => {
    const { prisma, client } = makePrismaMock();
    const aiClient = { executeTask: jest.fn() } as any;
    const config = {
      get: (key: string) =>
        key === 'AI001_COOLDOWN_SECONDS'
          ? '30'
          : key === 'AI001_MAX_CANDIDATES'
            ? '2'
            : undefined,
    } as any;
    const service = new TeamCandidateRankingService(prisma, aiClient, config);

    // 1. Trigger cooldown (latest run 5s ago)
    client.team.findUnique.mockResolvedValueOnce(makeTeamFixture());
    client.aICandidateRankingRun.findFirst.mockResolvedValueOnce({
      id: 10,
      createdAt: new Date(Date.now() - 5_000),
    });
    await expect(service.rankPendingCandidates(50, captainActor)).rejects.toThrow(
      TooManyRequestsException,
    );

    // 2. Trigger max candidate limit (3 pending requests > max 2)
    client.team.findUnique.mockResolvedValueOnce(makeTeamFixture());
    client.aICandidateRankingRun.findFirst.mockResolvedValueOnce(null);
    client.teamJoinRequest.findMany.mockResolvedValueOnce([
      { id: 1, userId: 10, message: null, status: TeamJoinRequestStatus.PENDING, createdAt: new Date(), user: { id: 10, name: 'A' } },
      { id: 2, userId: 11, message: null, status: TeamJoinRequestStatus.PENDING, createdAt: new Date(), user: { id: 11, name: 'B' } },
      { id: 3, userId: 12, message: null, status: TeamJoinRequestStatus.PENDING, createdAt: new Date(), user: { id: 12, name: 'C' } },
    ]);
    await expect(service.rankPendingCandidates(50, captainActor)).rejects.toThrow(
      BadRequestException,
    );
    expect(aiClient.executeTask).not.toHaveBeenCalled();
  });

  it('lists and retrieves historical runs for captain with live joinRequestStatus and accurate isStale reasons', async () => {
    const { prisma, client } = makePrismaMock();
    const aiClient = { executeTask: jest.fn() } as any;
    const service = new TeamCandidateRankingService(prisma, aiClient);

    const runCreatedAt = new Date('2026-12-08T10:00:00.000Z');
    const mockRun = {
      id: 901,
      teamId: 50,
      requestId: 'req-901',
      contractVersion: '1.0',
      provider: 'groq',
      modelName: 'llama-3.3-70b-versatile',
      summary: 'Người chơi 2 phù hợp nhất.',
      metadata: {
        evaluationMode: 'HYBRID_LLM',
        missingProfileCount: 0,
        durationMs: 1200,
        fallbackUsed: true,
        primaryProvider: 'gemini',
      },
      input: { team: { currentMemberCount: 1 } }, // snapshot had 1 member, live team has 2 -> ROSTER_CHANGED
      createdAt: runCreatedAt,
      items: [
        {
          joinRequestId: 301,
          candidateId: 10,
          rank: 1,
          score: 82.5,
          confidence: 0.88,
          preferredRatingSource: 'SYSTEM_RATING',
          reason: 'Phù hợp tốt.',
          analysis: {
            confidenceLevel: 'HIGH',
            eligibilityStatus: 'ELIGIBLE',
            profileActionNotice: null,
            strengths: ['Ổn định'],
            risks: [],
            ratingAssessment: { verifiedMatchCount: 10 },
            componentBreakdown: { effectiveSkillSignal: 75 },
          },
          candidate: { id: 10, name: 'Người chơi 2' },
          joinRequest: {
            status: TeamJoinRequestStatus.ACCEPTED, // changed from PENDING -> PENDING_REQUESTS_CHANGED
            message: 'xin vào đội',
            createdAt: new Date('2026-12-08T09:00:00.000Z'),
          },
        },
      ],
    };

    // Non-captain blocked from viewing history
    client.team.findUnique.mockResolvedValueOnce(makeTeamFixture({ captainId: 999 }));
    await expect(
      service.listRankingRuns(50, captainActor, { page: 1, limit: 10 }),
    ).rejects.toThrow(ForbiddenException);

    // Cross-team runId returns 404
    client.team.findUnique.mockResolvedValueOnce(makeTeamFixture());
    client.aICandidateRankingRun.findFirst.mockResolvedValueOnce(null);
    client.teamJoinRequest.findMany.mockResolvedValueOnce([]);
    await expect(
      service.getRankingRunById(50, 9999, captainActor),
    ).rejects.toThrow(NotFoundException);

    // Live run detail detects all 4 stale reasons when team is PENDING, roster changed, request accepted, profile updated
    client.team.findUnique.mockResolvedValueOnce(
      makeTeamFixture({ status: TeamStatus.PENDING }),
    );
    client.aICandidateRankingRun.findFirst.mockResolvedValueOnce(mockRun);
    client.teamJoinRequest.findMany.mockResolvedValueOnce([]);
    client.playerRating.findMany.mockResolvedValueOnce([
      {
        userId: 10,
        updatedAt: new Date('2026-12-08T11:00:00.000Z'), // newer than runCreatedAt -> PROFILES_UPDATED
        gameRatingUpdatedAt: new Date('2026-12-08T11:00:00.000Z'),
        systemRatingUpdatedAt: null,
      },
    ]);

    const detail = await service.getRankingRunById(50, 901, captainActor);
    expect(detail.runId).toBe(901);
    expect(detail.isStale).toBe(true);
    expect(detail.staleReasons).toEqual([
      'TEAM_STATUS_CHANGED',
      'ROSTER_CHANGED',
      'PENDING_REQUESTS_CHANGED',
      'PROFILES_UPDATED',
    ]);
    expect(detail.execution.fallbackUsed).toBe(true);
    expect(detail.execution.primaryProvider).toBe('gemini');
    expect(detail.items[0].joinRequestStatus).toBe(TeamJoinRequestStatus.ACCEPTED);
    expect(detail.items[0].candidate).toEqual({ id: 10, name: 'Người chơi 2' });
  });
});
