import { BadGatewayException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  AI001_CONTRACT_VERSION,
  AI001_TASK_CODE,
  Ai001CandidateInput,
  Ai001CandidateRankingInput,
  Ai001CandidateRankingResult,
  validateAi001Result,
} from '../../ai-contracts/ai001-candidate-ranking.contract';
import { AiServiceClient } from '../../ai-client/ai-service.client';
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
import { PrismaService } from '../../prisma/prisma.service';
import { CandidateRankingListQueryDto } from './dto/candidate-ranking.dto';

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d)/g;

const DEFAULT_COOLDOWN_SECONDS = 30;
const DEFAULT_MAX_CANDIDATES = 25;

export type Ai001StaleReason =
  | 'TEAM_STATUS_CHANGED'
  | 'ROSTER_CHANGED'
  | 'PENDING_REQUESTS_CHANGED'
  | 'PROFILES_UPDATED';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, item) => acc + item, 0);
  return round2(sum / values.length);
}

function parseNonNegativeInt(
  raw: string | number | undefined | null,
  fallback: number,
): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.floor(parsed);
}

/**
 * Keep the candidate's join message so AI can understand context, while redacting
 * obvious personal contact info (email / phone numbers) before leaving Backend.
 */
export function sanitizeCandidateMessage(message: string | null): string | null {
  if (!message) return null;
  const trimmed = message.trim();
  if (!trimmed) return null;
  return trimmed
    .replace(EMAIL_PATTERN, '[redacted-email]')
    .replace(PHONE_PATTERN, '[redacted-phone]');
}

/**
 * Replace raw joinRequestId numbers that an LLM may mention in summary text
 * with the candidate's display name on the Backend side (keeping AI Service PII-free).
 */
export function humanizeSummaryWithCandidateNames(
  summary: string,
  candidates: Array<{ joinRequestId: number; name: string }>,
): string {
  let result = summary;
  for (const { joinRequestId, name } of candidates) {
    const idStr = String(joinRequestId);
    result = result.replace(
      new RegExp(`(?:ứng viên\\s*)?(?:joinRequestId\\s*[:#]?\\s*|#)?\\b${idStr}\\b`, 'gi'),
      name,
    );
  }
  return result;
}

function setsEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((id) => setA.has(id));
}

function computeRunStaleState(params: {
  runCreatedAt: Date;
  runInput: any;
  runItems: Array<{
    joinRequestId: number;
    candidateId: number;
    joinRequest?: { status: TeamJoinRequestStatus } | null;
  }>;
  liveTeamStatus: TeamStatus;
  liveMemberCount: number;
  livePendingRequestIds: number[];
  liveProfileTimestampByUserId: Map<number, number>;
}): { isStale: boolean; staleReasons: Ai001StaleReason[] } {
  const staleReasons: Ai001StaleReason[] = [];

  if (params.liveTeamStatus !== TeamStatus.DRAFT) {
    staleReasons.push('TEAM_STATUS_CHANGED');
  }

  const snapshotMemberCount = params.runInput?.team?.currentMemberCount;
  if (
    typeof snapshotMemberCount === 'number' &&
    snapshotMemberCount !== params.liveMemberCount
  ) {
    staleReasons.push('ROSTER_CHANGED');
  }

  const runJoinRequestIds = params.runItems.map((item) => item.joinRequestId);
  const anyNonPending = params.runItems.some(
    (item) =>
      item.joinRequest &&
      item.joinRequest.status !== TeamJoinRequestStatus.PENDING,
  );
  if (
    anyNonPending ||
    !setsEqual(runJoinRequestIds, params.livePendingRequestIds)
  ) {
    staleReasons.push('PENDING_REQUESTS_CHANGED');
  }

  const runTimeMs = params.runCreatedAt.getTime();
  const anyProfileUpdated = params.runItems.some((item) => {
    const latestTs = params.liveProfileTimestampByUserId.get(item.candidateId);
    return latestTs !== undefined && latestTs > runTimeMs;
  });
  if (anyProfileUpdated) {
    staleReasons.push('PROFILES_UPDATED');
  }

  return {
    isStale: staleReasons.length > 0,
    staleReasons,
  };
}

@Injectable()
export class TeamCandidateRankingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aiServiceClient: AiServiceClient,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async rankPendingCandidates(
    teamId: number,
    actor: { id: number; role: Role; status: UserStatus },
  ) {
    this.assertActivePlayer(actor);

    const team = await this.prisma.client.team.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        name: true,
        status: true,
        captainId: true,
        category: {
          select: {
            id: true,
            name: true,
            participationType: true,
            minPlayers: true,
            maxPlayers: true,
            eligibilityNotes: true,
            game: {
              select: {
                id: true,
                name: true,
                slug: true,
                participationType: true,
              },
            },
            rankMin: {
              select: {
                id: true,
                name: true,
                tier: true,
                sortOrder: true,
                rankScore: true,
              },
            },
            rankMax: {
              select: {
                id: true,
                name: true,
                tier: true,
                sortOrder: true,
                rankScore: true,
              },
            },
            eligibilityRules: {
              orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
              select: {
                name: true,
                description: true,
                isRequired: true,
              },
            },
          },
        },
        members: {
          where: { leftAt: null },
          select: { userId: true },
        },
      },
    });

    if (!team) {
      throw new NotFoundException('Không tìm thấy đội.');
    }
    if (team.captainId !== actor.id) {
      throw new ForbiddenException(
        'Chỉ captain của đội mới có thể yêu cầu AI xếp hạng ứng viên.',
      );
    }
    if (
      team.category.participationType !== ParticipationType.TEAM ||
      team.category.game.participationType !== ParticipationType.TEAM
    ) {
      throw new BadRequestException(
        'Tính năng xếp hạng ứng viên chỉ hỗ trợ hạng mục dạng TEAM.',
      );
    }
    if (team.status !== TeamStatus.DRAFT) {
      throw new ConflictException(
        'Chỉ có thể xếp hạng ứng viên khi đội đang ở trạng thái DRAFT.',
      );
    }

    // Cooldown check (per team, backed by PostgreSQL without requiring Redis)
    const cooldownSeconds = this.getCooldownSeconds();
    if (
      cooldownSeconds > 0 &&
      typeof this.prisma.client.aICandidateRankingRun?.findFirst === 'function'
    ) {
      const latestRun = await this.prisma.client.aICandidateRankingRun.findFirst(
        {
          where: { teamId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true, createdAt: true },
        },
      );
      if (latestRun) {
        const elapsedMs = Date.now() - latestRun.createdAt.getTime();
        const cooldownMs = cooldownSeconds * 1000;
        if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
          const remainingSeconds = Math.ceil((cooldownMs - elapsedMs) / 1000);
          throw new TooManyRequestsException(
            `Vui lòng đợi ${remainingSeconds} giây trước khi chạy lại AI xếp hạng ứng viên cho đội này.`,
          );
        }
      }
    }

    const pendingRequests = await this.prisma.client.teamJoinRequest.findMany({
      where: {
        teamId,
        status: TeamJoinRequestStatus.PENDING,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        userId: true,
        message: true,
        status: true,
        createdAt: true,
        user: {
          select: { id: true, name: true },
        },
      },
    });

    if (pendingRequests.length === 0) {
      throw new BadRequestException(
        'Đội hiện không có yêu cầu tham gia nào đang chờ xử lý để xếp hạng.',
      );
    }

    const maxCandidates = this.getMaxCandidates();
    if (pendingRequests.length > maxCandidates) {
      throw new BadRequestException(
        `Đội hiện có ${pendingRequests.length} yêu cầu đang chờ, vượt quá giới hạn ${maxCandidates} ứng viên mỗi lần chạy AI001. Vui lòng xử lý bớt yêu cầu trước khi chạy lại.`,
      );
    }

    const gameId = team.category.game.id;
    const memberUserIds = team.members.map((member) => member.userId);
    const candidateUserIds = pendingRequests.map((req) => req.userId);
    const allUserIds = Array.from(new Set([...memberUserIds, ...candidateUserIds]));

    const ratings = await this.prisma.client.playerRating.findMany({
      where: {
        gameId,
        isActive: true,
        userId: { in: allUserIds },
      },
      select: {
        id: true,
        userId: true,
        gameRating: true,
        gameRatingUpdatedAt: true,
        systemRating: true,
        systemRatingUpdatedAt: true,
        rankPoints: true,
        rankSeason: true,
        rankUpdatedAt: true,
        yearsPlaying: true,
        matchesPlayed: true,
        winRate: true,
        currentRank: {
          select: {
            id: true,
            name: true,
            tier: true,
            sortOrder: true,
            rankScore: true,
          },
        },
        history: {
          where: { ratingScaleVersion: 1 },
          orderBy: { createdAt: 'desc' },
          select: {
            source: true,
            createdAt: true,
          },
        },
      },
    });

    const ratingByUserId = new Map<number, (typeof ratings)[number]>(
      ratings.map((rating) => [rating.userId, rating]),
    );

    const memberRatings = memberUserIds
      .map((userId) => ratingByUserId.get(userId))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    const memberGameRatings = memberRatings
      .map((item) => item.gameRating)
      .filter((value): value is number => typeof value === 'number');
    const memberSystemRatings = memberRatings
      .map((item) => item.systemRating)
      .filter((value): value is number => typeof value === 'number');
    const memberRankScores = memberRatings
      .map((item) => item.currentRank?.rankScore)
      .filter((value): value is number => typeof value === 'number');

    const evaluatedAt = new Date().toISOString();

    const candidateInputs: Ai001CandidateInput[] = pendingRequests.map((req) => {
      const rating = ratingByUserId.get(req.userId);
      const history = rating?.history ?? [];
      const matchHistory = history.filter(
        (entry) => entry.source === RatingSource.MATCH_RESULT,
      );
      const adminHistory = history.filter(
        (entry) => entry.source === RatingSource.ADMIN_ADJUSTMENT,
      );
      const userProvidedHistory = history.filter(
        (entry) => entry.source === RatingSource.USER_PROVIDED,
      );

      return {
        joinRequestId: req.id,
        requestedAt: req.createdAt.toISOString(),
        message: sanitizeCandidateMessage(req.message),
        hasActiveProfile: Boolean(rating),
        profile: rating
          ? {
              gameRating: rating.gameRating,
              gameRatingUpdatedAt: rating.gameRatingUpdatedAt
                ? rating.gameRatingUpdatedAt.toISOString()
                : null,
              systemRating: rating.systemRating,
              systemRatingUpdatedAt: rating.systemRatingUpdatedAt
                ? rating.systemRatingUpdatedAt.toISOString()
                : null,
              currentRank: rating.currentRank
                ? {
                    id: rating.currentRank.id,
                    name: rating.currentRank.name,
                    tier: rating.currentRank.tier,
                    sortOrder: rating.currentRank.sortOrder,
                    rankScore: rating.currentRank.rankScore,
                  }
                : null,
              rankPoints: rating.rankPoints,
              rankSeason: rating.rankSeason,
              rankUpdatedAt: rating.rankUpdatedAt
                ? rating.rankUpdatedAt.toISOString()
                : null,
              yearsPlaying: rating.yearsPlaying,
              matchesPlayed: rating.matchesPlayed,
              winRate: rating.winRate,
            }
          : null,
        systemRatingEvidence: {
          verifiedMatchCount: matchHistory.length,
          adminAdjustmentCount: adminHistory.length,
          userProvidedCount: userProvidedHistory.length,
          totalHistoryCount: history.length,
          latestVerifiedMatchAt: matchHistory[0]
            ? matchHistory[0].createdAt.toISOString()
            : null,
        },
      };
    });

    const aiInput: Ai001CandidateRankingInput = {
      evaluatedAt,
      game: {
        id: team.category.game.id,
        name: team.category.game.name,
        slug: team.category.game.slug,
        participationType: team.category.game.participationType,
      },
      category: {
        id: team.category.id,
        name: team.category.name,
        minPlayers: team.category.minPlayers,
        maxPlayers: team.category.maxPlayers,
        rankMin: team.category.rankMin,
        rankMax: team.category.rankMax,
        eligibilityNotes: team.category.eligibilityNotes,
        eligibilityRules: team.category.eligibilityRules,
      },
      team: {
        id: team.id,
        name: team.name,
        currentMemberCount: team.members.length,
        openSlots: Math.max(0, team.category.maxPlayers - team.members.length),
        rosterSummary: {
          profiledMemberCount: memberRatings.length,
          averageGameRating: average(memberGameRatings),
          averageSystemRating: average(memberSystemRatings),
          averageRankScore: average(memberRankScores),
        },
      },
      candidates: candidateInputs,
    };

    const requestId = randomUUID();
    const taskResponse = await this.aiServiceClient.executeTask<
      Ai001CandidateRankingInput,
      Ai001CandidateRankingResult
    >({
      requestId,
      taskCode: AI001_TASK_CODE,
      contractVersion: AI001_CONTRACT_VERSION,
      input: aiInput,
    });

    const expectedJoinRequestIds = pendingRequests.map((req) => req.id);
    let validatedResult: Ai001CandidateRankingResult;
    try {
      validatedResult = validateAi001Result(
        taskResponse.result,
        expectedJoinRequestIds,
      );
    } catch (error: any) {
      throw new BadGatewayException(
        error?.message || 'AI001 trả về dữ liệu không đúng hợp đồng.',
      );
    }

    const requestById = new Map<number, (typeof pendingRequests)[number]>(
      pendingRequests.map((req) => [req.id, req]),
    );
    const sortedRanked = [...validatedResult.rankedCandidates].sort(
      (a, b) => a.rank - b.rank,
    );

    const candidateDisplayList = pendingRequests.map((req) => ({
      joinRequestId: req.id,
      name: req.user.name,
    }));
    const humanizedSummary = humanizeSummaryWithCandidateNames(
      validatedResult.summary,
      candidateDisplayList,
    );

    const runMetadata = {
      evaluationMode: validatedResult.evaluationMode,
      missingProfileCount: validatedResult.missingProfileCount,
      durationMs: taskResponse.execution.durationMs,
      ...(taskResponse.execution.usage
        ? { usage: taskResponse.execution.usage }
        : {}),
      ...(taskResponse.execution.fallbackUsed !== undefined
        ? { fallbackUsed: taskResponse.execution.fallbackUsed }
        : {}),
      ...(taskResponse.execution.primaryProvider
        ? { primaryProvider: taskResponse.execution.primaryProvider }
        : {}),
    };

    const savedRun = await this.prisma.client.$transaction(async (tx: any) => {
      return tx.aICandidateRankingRun.create({
        data: {
          teamId: team.id,
          requestedById: actor.id,
          requestId: taskResponse.requestId,
          contractVersion: taskResponse.contractVersion,
          provider: taskResponse.execution.provider,
          modelName: taskResponse.execution.model,
          summary: humanizedSummary,
          metadata: runMetadata as any,
          input: aiInput as any,
          items: {
            create: sortedRanked.map((item) => {
              const joinReq = requestById.get(item.joinRequestId)!;
              return {
                joinRequestId: item.joinRequestId,
                candidateId: joinReq.userId,
                rank: item.rank,
                score: item.score,
                confidence: item.confidence,
                preferredRatingSource: item.preferredRatingSource,
                reason: item.reason,
                analysis: {
                  confidenceLevel: item.confidenceLevel,
                  eligibilityStatus: item.eligibilityStatus,
                  profileActionNotice: item.profileActionNotice,
                  strengths: item.strengths,
                  risks: item.risks,
                  ratingAssessment: item.ratingAssessment,
                  componentBreakdown: item.componentBreakdown,
                } as any,
              };
            }),
          },
        },
        select: {
          id: true,
          teamId: true,
          requestId: true,
          contractVersion: true,
          provider: true,
          modelName: true,
          createdAt: true,
        },
      });
    });

    return {
      runId: savedRun.id,
      requestId: savedRun.requestId,
      teamId: team.id,
      game: {
        id: team.category.game.id,
        name: team.category.game.name,
        slug: team.category.game.slug,
      },
      category: {
        id: team.category.id,
        name: team.category.name,
        minPlayers: team.category.minPlayers,
        maxPlayers: team.category.maxPlayers,
        rankMin: team.category.rankMin,
        rankMax: team.category.rankMax,
      },
      summary: humanizedSummary,
      missingProfileCount: validatedResult.missingProfileCount,
      evaluationMode: validatedResult.evaluationMode,
      execution: taskResponse.execution,
      createdAt: savedRun.createdAt,
      items: sortedRanked.map((item) => {
        const joinReq = requestById.get(item.joinRequestId)!;
        return {
          joinRequestId: item.joinRequestId,
          candidate: joinReq.user,
          joinRequestStatus: joinReq.status,
          requestedAt: joinReq.createdAt,
          message: joinReq.message,
          rank: item.rank,
          score: item.score,
          confidence: item.confidence,
          confidenceLevel: item.confidenceLevel,
          preferredRatingSource: item.preferredRatingSource,
          eligibilityStatus: item.eligibilityStatus,
          profileActionNotice: item.profileActionNotice,
          reason: item.reason,
          strengths: item.strengths,
          risks: item.risks,
          ratingAssessment: item.ratingAssessment,
          componentBreakdown: item.componentBreakdown,
        };
      }),
    };
  }

  async listRankingRuns(
    teamId: number,
    actor: { id: number; role: Role; status: UserStatus },
    query: CandidateRankingListQueryDto,
  ) {
    this.assertActivePlayer(actor);
    const team = await this.getTeamForCaptainHistory(teamId, actor.id);

    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const [runs, total, livePendingRequests] =
      await this.prisma.client.$transaction([
        this.prisma.client.aICandidateRankingRun.findMany({
          where: { teamId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
          select: {
            id: true,
            requestId: true,
            contractVersion: true,
            provider: true,
            modelName: true,
            summary: true,
            metadata: true,
            input: true,
            createdAt: true,
            items: {
              select: {
                joinRequestId: true,
                candidateId: true,
                joinRequest: { select: { status: true } },
              },
            },
          },
        }),
        this.prisma.client.aICandidateRankingRun.count({ where: { teamId } }),
        this.prisma.client.teamJoinRequest.findMany({
          where: { teamId, status: TeamJoinRequestStatus.PENDING },
          select: { id: true },
        }),
      ]);

    const candidateIds: number[] = Array.from(
      new Set<number>(
        runs.flatMap((run: any) =>
          run.items.map((item: any) => Number(item.candidateId)),
        ),
      ),
    );
    const liveProfileTimestampByUserId = await this.getProfileTimestampsMap(
      team.category.game.id,
      candidateIds,
    );
    const livePendingIds = livePendingRequests.map((r: any) => r.id);

    return {
      items: runs.map((run: any) => {
        const meta = (run.metadata ?? {}) as Record<string, any>;
        const stale = computeRunStaleState({
          runCreatedAt: run.createdAt,
          runInput: run.input,
          runItems: run.items,
          liveTeamStatus: team.status,
          liveMemberCount: team.members.length,
          livePendingRequestIds: livePendingIds,
          liveProfileTimestampByUserId,
        });

        return {
          runId: run.id,
          requestId: run.requestId,
          contractVersion: run.contractVersion,
          provider: run.provider,
          modelName: run.modelName,
          evaluationMode:
            meta.evaluationMode ??
            (run.provider === 'rule-based-baseline'
              ? 'RULE_BASED_BASELINE'
              : 'HYBRID_LLM'),
          summary: run.summary ?? null,
          candidateCount: run.items.length,
          missingProfileCount:
            typeof meta.missingProfileCount === 'number'
              ? meta.missingProfileCount
              : null,
          durationMs:
            typeof meta.durationMs === 'number' ? meta.durationMs : null,
          usage: meta.usage ?? null,
          fallbackUsed: Boolean(meta.fallbackUsed),
          primaryProvider: meta.primaryProvider ?? null,
          isStale: stale.isStale,
          staleReasons: stale.staleReasons,
          createdAt: run.createdAt,
        };
      }),
      total,
      page,
      limit,
    };
  }

  async getRankingRunById(
    teamId: number,
    runId: number,
    actor: { id: number; role: Role; status: UserStatus },
  ) {
    this.assertActivePlayer(actor);
    const team = await this.getTeamForCaptainHistory(teamId, actor.id);

    const [run, livePendingRequests] = await this.prisma.client.$transaction([
      this.prisma.client.aICandidateRankingRun.findFirst({
        where: { id: runId, teamId },
        select: {
          id: true,
          teamId: true,
          requestId: true,
          contractVersion: true,
          provider: true,
          modelName: true,
          summary: true,
          metadata: true,
          input: true,
          createdAt: true,
          items: {
            orderBy: { rank: 'asc' },
            select: {
              joinRequestId: true,
              candidateId: true,
              rank: true,
              score: true,
              confidence: true,
              preferredRatingSource: true,
              reason: true,
              analysis: true,
              candidate: { select: { id: true, name: true } },
              joinRequest: {
                select: {
                  status: true,
                  message: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.client.teamJoinRequest.findMany({
        where: { teamId, status: TeamJoinRequestStatus.PENDING },
        select: { id: true },
      }),
    ]);

    if (!run) {
      throw new NotFoundException('Không tìm thấy lịch sử xếp hạng ứng viên.');
    }

    const candidateIds = run.items.map((item: any) => item.candidateId);
    const liveProfileTimestampByUserId = await this.getProfileTimestampsMap(
      team.category.game.id,
      candidateIds,
    );
    const livePendingIds = livePendingRequests.map((r: any) => r.id);

    const stale = computeRunStaleState({
      runCreatedAt: run.createdAt,
      runInput: run.input,
      runItems: run.items,
      liveTeamStatus: team.status,
      liveMemberCount: team.members.length,
      livePendingRequestIds: livePendingIds,
      liveProfileTimestampByUserId,
    });

    const meta = (run.metadata ?? {}) as Record<string, any>;

    return {
      runId: run.id,
      requestId: run.requestId,
      teamId: team.id,
      game: {
        id: team.category.game.id,
        name: team.category.game.name,
        slug: team.category.game.slug,
      },
      category: {
        id: team.category.id,
        name: team.category.name,
        minPlayers: team.category.minPlayers,
        maxPlayers: team.category.maxPlayers,
        rankMin: team.category.rankMin,
        rankMax: team.category.rankMax,
      },
      summary: run.summary ?? null,
      missingProfileCount:
        typeof meta.missingProfileCount === 'number'
          ? meta.missingProfileCount
          : run.items.filter(
              (item: any) => item.preferredRatingSource === 'INSUFFICIENT_DATA',
            ).length,
      evaluationMode:
        meta.evaluationMode ??
        (run.provider === 'rule-based-baseline'
          ? 'RULE_BASED_BASELINE'
          : 'HYBRID_LLM'),
      execution: {
        service: 'gametour-ai-service',
        provider: run.provider,
        model: run.modelName,
        durationMs: typeof meta.durationMs === 'number' ? meta.durationMs : null,
        ...(meta.usage ? { usage: meta.usage } : {}),
        ...(meta.fallbackUsed !== undefined
          ? { fallbackUsed: Boolean(meta.fallbackUsed) }
          : {}),
        ...(meta.primaryProvider
          ? { primaryProvider: meta.primaryProvider }
          : {}),
      },
      isStale: stale.isStale,
      staleReasons: stale.staleReasons,
      createdAt: run.createdAt,
      items: run.items.map((item: any) => {
        const analysis = (item.analysis ?? {}) as Record<string, any>;
        return {
          joinRequestId: item.joinRequestId,
          candidate: item.candidate,
          joinRequestStatus: item.joinRequest?.status ?? null,
          requestedAt: item.joinRequest?.createdAt ?? null,
          message: item.joinRequest?.message ?? null,
          rank: item.rank,
          score: item.score,
          confidence: item.confidence,
          confidenceLevel: analysis.confidenceLevel ?? null,
          preferredRatingSource: item.preferredRatingSource,
          eligibilityStatus: analysis.eligibilityStatus ?? null,
          profileActionNotice: analysis.profileActionNotice ?? null,
          reason: item.reason,
          strengths: Array.isArray(analysis.strengths)
            ? analysis.strengths
            : [],
          risks: Array.isArray(analysis.risks) ? analysis.risks : [],
          ratingAssessment: analysis.ratingAssessment ?? null,
          componentBreakdown: analysis.componentBreakdown ?? null,
        };
      }),
    };
  }

  private assertActivePlayer(actor: { role: Role; status: UserStatus }) {
    if (actor.role !== Role.PLAYER || actor.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException(
        'Chỉ người chơi đang hoạt động mới có thể sử dụng xếp hạng ứng viên.',
      );
    }
  }

  private async getTeamForCaptainHistory(teamId: number, actorId: number) {
    const team = await this.prisma.client.team.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        status: true,
        captainId: true,
        category: {
          select: {
            id: true,
            name: true,
            minPlayers: true,
            maxPlayers: true,
            game: {
              select: { id: true, name: true, slug: true },
            },
            rankMin: {
              select: {
                id: true,
                name: true,
                tier: true,
                sortOrder: true,
                rankScore: true,
              },
            },
            rankMax: {
              select: {
                id: true,
                name: true,
                tier: true,
                sortOrder: true,
                rankScore: true,
              },
            },
          },
        },
        members: {
          where: { leftAt: null },
          select: { userId: true },
        },
      },
    });
    if (!team) {
      throw new NotFoundException('Không tìm thấy đội.');
    }
    if (team.captainId !== actorId) {
      throw new ForbiddenException(
        'Chỉ captain của đội mới có thể xem lịch sử xếp hạng ứng viên.',
      );
    }
    return team;
  }

  private async getProfileTimestampsMap(
    gameId: number,
    userIds: number[],
  ): Promise<Map<number, number>> {
    const map = new Map<number, number>();
    if (userIds.length === 0) return map;

    const rows = await this.prisma.client.playerRating.findMany({
      where: { gameId, userId: { in: userIds } },
      select: {
        userId: true,
        updatedAt: true,
        gameRatingUpdatedAt: true,
        systemRatingUpdatedAt: true,
      },
    });

    for (const row of rows) {
      const timestamps = [
        row.updatedAt?.getTime(),
        row.gameRatingUpdatedAt?.getTime(),
        row.systemRatingUpdatedAt?.getTime(),
      ].filter((value): value is number => typeof value === 'number');
      if (timestamps.length > 0) {
        map.set(row.userId, Math.max(...timestamps));
      }
    }
    return map;
  }

  private getCooldownSeconds(): number {
    return parseNonNegativeInt(
      this.config?.get<string>('AI001_COOLDOWN_SECONDS'),
      DEFAULT_COOLDOWN_SECONDS,
    );
  }

  private getMaxCandidates(): number {
    const parsed = parseNonNegativeInt(
      this.config?.get<string>('AI001_MAX_CANDIDATES'),
      DEFAULT_MAX_CANDIDATES,
    );
    return parsed > 0 ? parsed : DEFAULT_MAX_CANDIDATES;
  }
}
