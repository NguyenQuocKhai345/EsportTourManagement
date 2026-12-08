import { BadGatewayException, Injectable } from '@nestjs/common';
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

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d)/g;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, item) => acc + item, 0);
  return round2(sum / values.length);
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

@Injectable()
export class TeamCandidateRankingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aiServiceClient: AiServiceClient,
  ) {}

  async rankPendingCandidates(
    teamId: number,
    actor: { id: number; role: Role; status: UserStatus },
  ) {
    if (actor.role !== Role.PLAYER || actor.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException(
        'Chỉ người chơi đang hoạt động mới có thể yêu cầu xếp hạng ứng viên.',
      );
    }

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

    // Build roster summary from current active members (strictly aggregate stats, no PII)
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

    const savedRun = await this.prisma.client.$transaction(async (tx: any) => {
      const run = await tx.aICandidateRankingRun.create({
        data: {
          teamId: team.id,
          requestedById: actor.id,
          requestId: taskResponse.requestId,
          contractVersion: taskResponse.contractVersion,
          provider: taskResponse.execution.provider,
          modelName: taskResponse.execution.model,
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
      return run;
    });

    const candidateDisplayList = pendingRequests.map((req) => ({
      joinRequestId: req.id,
      name: req.user.name,
    }));
    const humanizedSummary = humanizeSummaryWithCandidateNames(
      validatedResult.summary,
      candidateDisplayList,
    );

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
}
