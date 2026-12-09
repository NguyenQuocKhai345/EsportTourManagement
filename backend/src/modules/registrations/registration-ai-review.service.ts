import { BadGatewayException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  AI002_CONTRACT_VERSION,
  AI002_TASK_CODE,
  Ai002CategoryRegistrationReviewInput,
  Ai002CategoryRegistrationReviewResult,
  Ai002MemberInput,
  Ai002PendingRegistrationInput,
  Ai002RuleDocumentInput,
  validateAi002Result,
} from '../../ai-contracts/ai002-registration-review.contract';
import { AiServiceClient } from '../../ai-client/ai-service.client';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '../../format-response/errors/error';
import {
  AIReviewRecommendation,
  ParticipationType,
  RatingSource,
  RegistrationStatus,
  Role,
  TeamStatus,
  UserStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d)/g;

const MAX_GENERAL_RULES_CHARS = 2500;
const MAX_CHUNKS_PER_DOCUMENT = 10;
const MAX_CHUNK_CHARS = 1200;
const MAX_APPLICATION_STRING_CHARS = 800;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return round2(values.reduce((acc, item) => acc + item, 0) / values.length);
}

function sanitizeText(text: string, maxLength: number): string {
  const redacted = text
    .trim()
    .replace(EMAIL_PATTERN, '[redacted-email]')
    .replace(PHONE_PATTERN, '[redacted-phone]');
  if (redacted.length <= maxLength) {
    return redacted;
  }
  return `${redacted.slice(0, maxLength - 3)}...`;
}

function sanitizeJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 5) {
    return '[truncated]';
  }
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    return sanitizeText(value, MAX_APPLICATION_STRING_CHARS);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((item) => sanitizeJsonValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).slice(
      0,
      30,
    );
    const result: Record<string, unknown> = {};
    for (const [key, item] of entries) {
      result[key] = sanitizeJsonValue(item, depth + 1);
    }
    return result;
  }
  return String(value);
}

/**
 * Redact emails and phone numbers recursively inside Registration.application
 * before sending payload outside Backend to AI Service.
 */
export function sanitizeRegistrationApplication(
  application: unknown,
): Record<string, unknown> | null {
  if (
    !application ||
    typeof application !== 'object' ||
    Array.isArray(application)
  ) {
    return null;
  }
  return sanitizeJsonValue(application, 0) as Record<string, unknown>;
}

/**
 * Replace anonymized "Thành viên #<userId>" markers from AI Service with
 * member display names on the Backend side so AI Service stays PII-free.
 */
export function humanizeMemberReferences(
  text: string,
  members: Array<{ id: number; name: string }>,
): string {
  let result = text;
  for (const member of members) {
    const idStr = String(member.id);
    result = result.replace(
      new RegExp(
        `(thành viên\\s*)?(?:userId\\s*[:#]?\\s*|#)${idStr}\\b`,
        'gi',
      ),
      (_match, prefix) => (prefix ? `${prefix}${member.name}` : member.name),
    );
  }
  return result;
}

@Injectable()
export class RegistrationAiReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aiServiceClient: AiServiceClient,
  ) {}

  async reviewCategoryPendingRegistrations(
    categoryId: number,
    actor: { id: number; role: Role; status?: UserStatus },
  ) {
    this.assertOrganizerOrAdmin(actor);

    const category = await this.prisma.client.category.findUnique({
      where: { id: categoryId },
      include: {
        tournament: {
          select: {
            id: true,
            name: true,
            organizerId: true,
            status: true,
            generalRules: true,
          },
        },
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
            id: true,
            name: true,
            description: true,
            isRequired: true,
            sortOrder: true,
          },
        },
      },
    });

    if (!category) {
      throw new NotFoundException('Không tìm thấy hạng mục.');
    }

    const tournament = category.tournament;
    if (actor.role !== Role.ADMIN && tournament.organizerId !== actor.id) {
      throw new ForbiddenException(
        'Bạn không có quyền yêu cầu AI đánh giá hồ sơ của giải đấu này.',
      );
    }

    const [acceptedTeams, pendingRegistrations, ruleDocuments] =
      await Promise.all([
        this.prisma.client.team.findMany({
          where: {
            categoryId: category.id,
            status: TeamStatus.ACCEPTED,
          },
          select: {
            id: true,
            members: {
              where: { leftAt: null },
              select: { userId: true },
            },
          },
        }),
        this.prisma.client.registration.findMany({
          where: {
            status: RegistrationStatus.PENDING,
            team: { categoryId: category.id },
          },
          orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
          include: {
            team: {
              select: {
                id: true,
                name: true,
                tag: true,
                status: true,
                captainId: true,
                members: {
                  where: { leftAt: null },
                  orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
                  include: {
                    user: {
                      select: {
                        id: true,
                        name: true,
                        role: true,
                        status: true,
                      },
                    },
                  },
                },
              },
            },
          },
        }),
        this.prisma.client.ruleDocument.findMany({
          where: {
            tournamentId: tournament.id,
            OR: [{ categoryId: null }, { categoryId: category.id }],
          },
          orderBy: [{ categoryId: 'asc' }, { id: 'asc' }],
          include: {
            chunks: {
              orderBy: { chunkIndex: 'asc' },
              take: MAX_CHUNKS_PER_DOCUMENT,
              select: {
                id: true,
                chunkIndex: true,
                pageNumber: true,
                content: true,
              },
            },
          },
        }),
      ]);

    const acceptedTeamsCount = acceptedTeams.length;
    const remainingSlots =
      category.maxTeams !== null
        ? Math.max(0, category.maxTeams - acceptedTeamsCount)
        : null;

    if (remainingSlots !== null && remainingSlots <= 0) {
      throw new ConflictException(
        `Hạng mục đã đạt giới hạn tối đa số đội được duyệt (${acceptedTeamsCount}/${category.maxTeams} đội), không còn suất trống để AI đề xuất thêm.`,
      );
    }

    const validPendingRegistrations = pendingRegistrations.filter(
      (reg: any) => reg.team.members.length > 0,
    );
    if (validPendingRegistrations.length === 0) {
      throw new BadRequestException(
        'Hạng mục hiện không có hồ sơ đăng ký nào đang chờ duyệt (PENDING) để AI đánh giá.',
      );
    }

    const acceptedMemberUserIds: number[] = Array.from(
      new Set<number>(
        acceptedTeams.flatMap((team: any) =>
          team.members.map((member: any) => member.userId as number),
        ),
      ),
    );
    const pendingMemberUserIds: number[] = Array.from(
      new Set<number>(
        validPendingRegistrations.flatMap((reg: any) =>
          reg.team.members.map((member: any) => member.userId as number),
        ),
      ),
    );
    const allUserIds: number[] = Array.from(
      new Set<number>([...acceptedMemberUserIds, ...pendingMemberUserIds]),
    );

    const [playerRatings, otherCategoryMemberships] = await Promise.all([
      this.prisma.client.playerRating.findMany({
        where: {
          userId: { in: allUserIds },
          gameId: category.game.id,
          isActive: true,
        },
        include: {
          currentRank: {
            select: {
              id: true,
              name: true,
              tier: true,
              sortOrder: true,
              rankScore: true,
              isActive: true,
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
      }),
      this.prisma.client.teamMember.findMany({
        where: {
          userId: { in: pendingMemberUserIds },
          leftAt: null,
          team: {
            categoryId: { not: category.id },
            status: {
              in: [TeamStatus.DRAFT, TeamStatus.PENDING, TeamStatus.ACCEPTED],
            },
            category: {
              tournamentId: tournament.id,
            },
          },
        },
        select: {
          userId: true,
          team: {
            select: {
              category: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const ratingsByUserId = new Map<number, (typeof playerRatings)[number]>(
      playerRatings.map((rating: any) => [rating.userId, rating]),
    );

    // Benchmark skill across already-accepted teams in this category
    const acceptedGameRatings: number[] = [];
    const acceptedSystemRatings: number[] = [];
    const acceptedRankScores: number[] = [];
    let acceptedProfiledCount = 0;

    for (const userId of acceptedMemberUserIds) {
      const rating = ratingsByUserId.get(userId);
      if (!rating) continue;
      acceptedProfiledCount += 1;
      if (rating.gameRating !== null) {
        acceptedGameRatings.push(rating.gameRating);
      }
      if (rating.systemRating !== null) {
        acceptedSystemRatings.push(rating.systemRating);
      }
      if (rating.currentRank?.isActive) {
        acceptedRankScores.push(rating.currentRank.rankScore);
      }
    }

    const otherCategoriesByUserId = new Map<
      number,
      Map<number, { categoryId: number; categoryName: string }>
    >();
    for (const membership of otherCategoryMemberships) {
      let map = otherCategoriesByUserId.get(membership.userId);
      if (!map) {
        map = new Map();
        otherCategoriesByUserId.set(membership.userId, map);
      }
      map.set(membership.team.category.id, {
        categoryId: membership.team.category.id,
        categoryName: membership.team.category.name,
      });
    }

    const memberDisplayById = new Map<number, { id: number; name: string }>();
    const registrationRecordById = new Map<
      number,
      (typeof validPendingRegistrations)[number]
    >();

    const registrationInputs: Ai002PendingRegistrationInput[] =
      validPendingRegistrations.map((reg: any) => {
        registrationRecordById.set(reg.id, reg);

        const members: Ai002MemberInput[] = reg.team.members.map(
          (member: any) => {
            memberDisplayById.set(member.user.id, {
              id: member.user.id,
              name: member.user.name,
            });

            const rating = ratingsByUserId.get(member.userId) ?? null;
            const history = rating?.history ?? [];
            const verifiedMatches = history.filter(
              (item: any) => item.source === RatingSource.MATCH_RESULT,
            );
            const adminAdjustments = history.filter(
              (item: any) => item.source === RatingSource.ADMIN_ADJUSTMENT,
            );
            const userProvided = history.filter(
              (item: any) => item.source === RatingSource.USER_PROVIDED,
            );
            const activeRank =
              rating?.currentRank && rating.currentRank.isActive
                ? {
                    id: rating.currentRank.id,
                    name: rating.currentRank.name,
                    tier: rating.currentRank.tier,
                    sortOrder: rating.currentRank.sortOrder,
                    rankScore: rating.currentRank.rankScore,
                  }
                : null;

            return {
              userId: member.userId,
              role: member.role === 'CAPTAIN' ? 'CAPTAIN' : 'MEMBER',
              accountStatus: String(member.user.status),
              accountRole: String(member.user.role),
              otherActiveCategoriesInSameTournament: Array.from(
                otherCategoriesByUserId.get(member.userId)?.values() ?? [],
              ),
              hasActiveProfile: Boolean(rating),
              profile: rating
                ? {
                    gameRating: rating.gameRating,
                    gameRatingUpdatedAt:
                      rating.gameRatingUpdatedAt?.toISOString() ?? null,
                    systemRating: rating.systemRating,
                    systemRatingUpdatedAt:
                      rating.systemRatingUpdatedAt?.toISOString() ?? null,
                    currentRank: activeRank,
                    rankPoints: rating.rankPoints,
                    rankSeason: rating.rankSeason,
                    rankUpdatedAt: rating.rankUpdatedAt?.toISOString() ?? null,
                    yearsPlaying: rating.yearsPlaying,
                    matchesPlayed: rating.matchesPlayed,
                    winRate: rating.winRate,
                  }
                : null,
              systemRatingEvidence: {
                verifiedMatchCount: verifiedMatches.length,
                adminAdjustmentCount: adminAdjustments.length,
                userProvidedCount: userProvided.length,
                totalHistoryCount: history.length,
                latestVerifiedMatchAt:
                  verifiedMatches[0]?.createdAt?.toISOString() ?? null,
              },
            };
          },
        );

        return {
          registrationId: reg.id,
          teamId: reg.team.id,
          teamName: reg.team.name,
          teamTag: reg.team.tag ?? null,
          submittedAt: reg.submittedAt.toISOString(),
          application: sanitizeRegistrationApplication(reg.application),
          activeMemberCount: reg.team.members.length,
          members,
        };
      });

    const ruleDocumentInputs: Ai002RuleDocumentInput[] = ruleDocuments.map(
      (doc: any) => ({
        id: doc.id,
        scope:
          doc.categoryId === null ? 'TOURNAMENT_GENERAL' : 'CATEGORY_SPECIFIC',
        title: doc.title,
        mimeType: doc.mimeType ?? null,
        isProcessed: Boolean(doc.isProcessed),
        chunks: (doc.chunks ?? []).map((chunk: any) => ({
          id: chunk.id,
          chunkIndex: chunk.chunkIndex,
          pageNumber: chunk.pageNumber ?? null,
          content: sanitizeText(String(chunk.content ?? ''), MAX_CHUNK_CHARS),
        })),
      }),
    );

    const evaluatedAt = new Date().toISOString();
    const requestId = randomUUID();

    const aiInput: Ai002CategoryRegistrationReviewInput = {
      evaluatedAt,
      tournament: {
        id: tournament.id,
        name: tournament.name,
        status: String(tournament.status),
        generalRules: tournament.generalRules
          ? sanitizeText(tournament.generalRules, MAX_GENERAL_RULES_CHARS)
          : null,
      },
      game: {
        id: category.game.id,
        name: category.game.name,
        slug: category.game.slug,
        participationType:
          category.game.participationType === ParticipationType.SOLO
            ? 'SOLO'
            : 'TEAM',
      },
      category: {
        id: category.id,
        name: category.name,
        participationType:
          category.participationType === ParticipationType.SOLO
            ? 'SOLO'
            : 'TEAM',
        minPlayers: category.minPlayers,
        maxPlayers: category.maxPlayers,
        maxTeams: category.maxTeams ?? null,
        acceptedTeamsCount,
        remainingSlots,
        rankMin: category.rankMin
          ? {
              id: category.rankMin.id,
              name: category.rankMin.name,
              tier: category.rankMin.tier,
              sortOrder: category.rankMin.sortOrder,
              rankScore: category.rankMin.rankScore,
            }
          : null,
        rankMax: category.rankMax
          ? {
              id: category.rankMax.id,
              name: category.rankMax.name,
              tier: category.rankMax.tier,
              sortOrder: category.rankMax.sortOrder,
              rankScore: category.rankMax.rankScore,
            }
          : null,
        eligibilityNotes: category.eligibilityNotes ?? null,
        eligibilityRules: category.eligibilityRules.map((rule: any) => ({
          id: rule.id,
          name: rule.name,
          description: rule.description,
          isRequired: rule.isRequired,
          sortOrder: rule.sortOrder,
        })),
      },
      acceptedRosterBenchmark: {
        acceptedTeamCount: acceptedTeamsCount,
        profiledMemberCount: acceptedProfiledCount,
        averageGameRating: average(acceptedGameRatings),
        averageSystemRating: average(acceptedSystemRatings),
        averageRankScore: average(acceptedRankScores),
      },
      ruleDocuments: ruleDocumentInputs,
      registrations: registrationInputs,
    };

    const taskResult = await this.aiServiceClient.executeTask<
      Ai002CategoryRegistrationReviewInput,
      Ai002CategoryRegistrationReviewResult
    >({
      requestId,
      taskCode: AI002_TASK_CODE,
      contractVersion: AI002_CONTRACT_VERSION,
      input: aiInput,
    });

    const expectedRegistrations = registrationInputs.map((reg) => ({
      registrationId: reg.registrationId,
      memberUserIds: reg.members.map((member) => member.userId),
    }));
    const expectedRuleIds: number[] = category.eligibilityRules.map(
      (rule: any) => rule.id,
    );

    let validatedResult: Ai002CategoryRegistrationReviewResult;
    try {
      validatedResult = validateAi002Result(
        taskResult.result,
        expectedRegistrations,
        expectedRuleIds,
      );
    } catch (error: any) {
      throw new BadGatewayException(
        `AI Service trả về dữ liệu AI002 không hợp lệ: ${error?.message || 'Unknown validation error'}`,
      );
    }

    const allMemberDisplays = Array.from(memberDisplayById.values());
    const humanizedCategorySummary = humanizeMemberReferences(
      validatedResult.summary,
      allMemberDisplays,
    );

    const savedReviewsByRegId = new Map<number, any>();

    await this.prisma.client.$transaction(async (tx: any) => {
      for (const item of validatedResult.rankedRegistrations) {
        const regRecord = registrationRecordById.get(item.registrationId);
        const teamMemberDisplays = (regRecord?.team?.members ?? []).map(
          (member: any) => ({
            id: member.user.id as number,
            name: member.user.name as string,
          }),
        );

        const humanizedReason = humanizeMemberReferences(
          item.reason,
          teamMemberDisplays,
        );
        const humanizedStrengths = item.strengths.map((s) =>
          humanizeMemberReferences(s, teamMemberDisplays),
        );
        const humanizedRisks = item.risks.map((r) =>
          humanizeMemberReferences(r, teamMemberDisplays),
        );
        const humanizedActions = item.suggestedActionsForBtc.map((a) =>
          humanizeMemberReferences(a, teamMemberDisplays),
        );

        const saved = await tx.registrationAIReview.create({
          data: {
            registrationId: item.registrationId,
            requestedById: actor.id,
            requestId: taskResult.requestId,
            contractVersion: taskResult.contractVersion,
            provider: taskResult.execution.provider,
            modelName: taskResult.execution.model,
            recommendation: item.recommendation as AIReviewRecommendation,
            confidence: item.confidence,
            summary: humanizedReason,
            findings: {
              rank: item.rank,
              totalPendingCompared: validatedResult.rankedRegistrations.length,
              fitScore: item.fitScore,
              componentBreakdown: item.componentBreakdown,
              strengths: humanizedStrengths,
              risks: humanizedRisks,
              suggestedActionsForBtc: humanizedActions,
              eligibilityRuleChecks: item.eligibilityRuleChecks,
              ruleDocumentReferences: validatedResult.ruleDocumentReferences,
              memberAssessments: item.memberAssessments,
            },
            input: {
              categoryId: category.id,
              remainingSlots,
              registration: registrationInputs.find(
                (reg) => reg.registrationId === item.registrationId,
              ),
            },
            metadata: {
              categoryId: category.id,
              categorySummary: humanizedCategorySummary,
              evaluationMode: validatedResult.evaluationMode,
              confidenceLevel: item.confidenceLevel,
              durationMs: taskResult.execution.durationMs,
              usage: taskResult.execution.usage ?? null,
              fallbackUsed: taskResult.execution.fallbackUsed ?? false,
              primaryProvider: taskResult.execution.primaryProvider ?? null,
              snapshot: {
                registrationStatus: regRecord?.status ?? 'PENDING',
                submittedAt: regRecord?.submittedAt?.toISOString() ?? null,
                activeMemberUserIds: teamMemberDisplays.map((m) => m.id),
                acceptedTeamsCount,
                maxTeams: category.maxTeams ?? null,
                pendingRegistrationIds: registrationInputs.map(
                  (reg) => reg.registrationId,
                ),
              },
            },
          },
        });

        savedReviewsByRegId.set(item.registrationId, {
          review: saved,
          humanizedReason,
          humanizedStrengths,
          humanizedRisks,
          humanizedActions,
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'CATEGORY_REGISTRATION_AI_REVIEW_REQUESTED',
          entityType: 'Category',
          entityId: String(category.id),
          changes: {
            requestId: taskResult.requestId,
            evaluatedRegistrationCount:
              validatedResult.rankedRegistrations.length,
            recommendedApproveCount: validatedResult.recommendedApproveCount,
            reviewCount: validatedResult.reviewCount,
            rejectCount: validatedResult.rejectCount,
            provider: taskResult.execution.provider,
            modelName: taskResult.execution.model,
            evaluationMode: validatedResult.evaluationMode,
          },
        },
      });
    });

    const orderedItems = [...validatedResult.rankedRegistrations]
      .sort((a, b) => a.rank - b.rank)
      .map((item) => {
        const regRecord = registrationRecordById.get(item.registrationId);
        const savedBundle = savedReviewsByRegId.get(item.registrationId);

        return {
          reviewId: savedBundle.review.id,
          registrationId: item.registrationId,
          registrationStatus: regRecord?.status ?? RegistrationStatus.PENDING,
          submittedAt: regRecord?.submittedAt?.toISOString() ?? null,
          team: {
            id: regRecord?.team?.id ?? item.teamId,
            name: regRecord?.team?.name ?? `Team #${item.teamId}`,
            tag: regRecord?.team?.tag ?? null,
            status: regRecord?.team?.status ?? TeamStatus.PENDING,
            activeMemberCount: regRecord?.team?.members?.length ?? 0,
          },
          rank: item.rank,
          fitScore: item.fitScore,
          recommendation: item.recommendation,
          confidence: item.confidence,
          confidenceLevel: item.confidenceLevel,
          reason: savedBundle.humanizedReason,
          strengths: savedBundle.humanizedStrengths,
          risks: savedBundle.humanizedRisks,
          suggestedActionsForBtc: savedBundle.humanizedActions,
          componentBreakdown: item.componentBreakdown,
          eligibilityRuleChecks: item.eligibilityRuleChecks,
          memberAssessments: item.memberAssessments.map((assessment) => ({
            ...assessment,
            member: memberDisplayById.get(assessment.userId) ?? {
              id: assessment.userId,
              name: `User #${assessment.userId}`,
            },
          })),
        };
      });

    return {
      requestId: taskResult.requestId,
      decisionNote:
        'Kết quả AI chỉ mang tính tham khảo và xếp hạng đề xuất; Ban tổ chức là người quyết định duyệt/từ chối cuối cùng.',
      tournament: {
        id: tournament.id,
        name: tournament.name,
        status: tournament.status,
      },
      game: {
        id: category.game.id,
        name: category.game.name,
        slug: category.game.slug,
      },
      category: {
        id: category.id,
        name: category.name,
        participationType: category.participationType,
        minPlayers: category.minPlayers,
        maxPlayers: category.maxPlayers,
        maxTeams: category.maxTeams ?? null,
        acceptedTeamsCount,
        remainingSlots,
        rankMin: category.rankMin
          ? { id: category.rankMin.id, name: category.rankMin.name }
          : null,
        rankMax: category.rankMax
          ? { id: category.rankMax.id, name: category.rankMax.name }
          : null,
      },
      summary: humanizedCategorySummary,
      evaluationMode: validatedResult.evaluationMode,
      recommendedApproveCount: validatedResult.recommendedApproveCount,
      reviewCount: validatedResult.reviewCount,
      rejectCount: validatedResult.rejectCount,
      ruleDocumentReferences: validatedResult.ruleDocumentReferences,
      execution: taskResult.execution,
      createdAt: evaluatedAt,
      items: orderedItems,
    };
  }

  private assertOrganizerOrAdmin(actor: {
    id: number;
    role: Role;
    status?: UserStatus;
  }) {
    if (actor.role !== Role.BTC && actor.role !== Role.ADMIN) {
      throw new ForbiddenException(
        'Chỉ Ban tổ chức hoặc Quản trị viên mới có quyền yêu cầu AI đánh giá hồ sơ.',
      );
    }
    if (actor.status !== undefined && actor.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException(
        'Tài khoản không ở trạng thái hoạt động để thực hiện thao tác này.',
      );
    }
  }
}
