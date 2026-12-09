import { BadGatewayException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
  TooManyRequestsException,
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
import { CategoryAiReviewListQueryDto } from './dto/registration.dto';

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d)/g;

const MAX_GENERAL_RULES_CHARS = 2500;
const MAX_CHUNKS_PER_DOCUMENT = 10;
const MAX_CHUNK_CHARS = 1200;
const MAX_APPLICATION_STRING_CHARS = 800;

const DEFAULT_COOLDOWN_SECONDS = 30;
const DEFAULT_MAX_REGISTRATIONS = 20;

export type Ai002StaleReason =
  | 'PENDING_REGISTRATIONS_CHANGED'
  | 'CATEGORY_QUOTA_CHANGED'
  | 'ROSTER_CHANGED'
  | 'PROFILES_UPDATED'
  | 'CATEGORY_RULES_CHANGED'
  | 'APPLICATIONS_UPDATED';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return round2(values.reduce((acc, item) => acc + item, 0) / values.length);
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

function setsEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((id) => setA.has(id));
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

interface LiveCategoryStaleContext {
  livePendingRegIds: number[];
  liveAcceptedTeamsCount: number;
  liveMaxTeams: number | null;
  liveRosterUserIdsByTeamId: Map<number, number[]>;
  liveRegStatusByRegId: Map<number, RegistrationStatus>;
  liveRegUpdatedAtByRegId: Map<number, number>;
  liveProfileTimestampByUserId: Map<number, number>;
  latestRuleOrCategoryUpdatedAtMs: number;
}

function computeRunStaleState(
  runCreatedAt: Date,
  reviewsInRun: Array<{
    registrationId: number;
    metadata: any;
    registration?: {
      teamId: number;
      status: RegistrationStatus;
      updatedAt?: Date;
    } | null;
  }>,
  live: LiveCategoryStaleContext,
): { isStale: boolean; staleReasons: Ai002StaleReason[] } {
  const staleReasons: Ai002StaleReason[] = [];
  const runTimeMs = runCreatedAt.getTime();
  const sampleMeta = reviewsInRun[0]?.metadata ?? {};
  const sampleSnapshot = sampleMeta?.snapshot ?? {};

  // 1. PENDING_REGISTRATIONS_CHANGED
  const runRegIds = reviewsInRun.map((r) => r.registrationId);
  const snapshotPendingIds: number[] = Array.isArray(
    sampleSnapshot.pendingRegistrationIds,
  )
    ? sampleSnapshot.pendingRegistrationIds
    : runRegIds;
  const anyNonPending = runRegIds.some((regId) => {
    const liveStatus = live.liveRegStatusByRegId.get(regId);
    return liveStatus !== undefined && liveStatus !== RegistrationStatus.PENDING;
  });
  if (anyNonPending || !setsEqual(snapshotPendingIds, live.livePendingRegIds)) {
    staleReasons.push('PENDING_REGISTRATIONS_CHANGED');
  }

  // 2. CATEGORY_QUOTA_CHANGED
  if (
    (typeof sampleSnapshot.acceptedTeamsCount === 'number' &&
      sampleSnapshot.acceptedTeamsCount !== live.liveAcceptedTeamsCount) ||
    (sampleSnapshot.maxTeams !== undefined &&
      sampleSnapshot.maxTeams !== live.liveMaxTeams)
  ) {
    staleReasons.push('CATEGORY_QUOTA_CHANGED');
  }

  // 3. ROSTER_CHANGED
  let rosterChanged = false;
  const runMemberUserIds = new Set<number>();
  for (const review of reviewsInRun) {
    const snapMembers: number[] = Array.isArray(
      review.metadata?.snapshot?.activeMemberUserIds,
    )
      ? review.metadata.snapshot.activeMemberUserIds
      : [];
    for (const uid of snapMembers) runMemberUserIds.add(uid);

    const teamId = review.registration?.teamId;
    if (teamId !== undefined && snapMembers.length > 0) {
      const liveMembers = live.liveRosterUserIdsByTeamId.get(teamId);
      if (liveMembers && !setsEqual(snapMembers, liveMembers)) {
        rosterChanged = true;
      }
    }
  }
  if (rosterChanged) {
    staleReasons.push('ROSTER_CHANGED');
  }

  // 4. PROFILES_UPDATED
  let profileUpdated = false;
  for (const uid of runMemberUserIds) {
    const latestProfileTs = live.liveProfileTimestampByUserId.get(uid);
    if (latestProfileTs !== undefined && latestProfileTs > runTimeMs) {
      profileUpdated = true;
      break;
    }
  }
  if (profileUpdated) {
    staleReasons.push('PROFILES_UPDATED');
  }

  // 5. CATEGORY_RULES_CHANGED
  if (live.latestRuleOrCategoryUpdatedAtMs > runTimeMs) {
    staleReasons.push('CATEGORY_RULES_CHANGED');
  }

  // 6. APPLICATIONS_UPDATED
  const anyAppUpdated = runRegIds.some((regId) => {
    const updatedTs = live.liveRegUpdatedAtByRegId.get(regId);
    return updatedTs !== undefined && updatedTs > runTimeMs;
  });
  if (anyAppUpdated) {
    staleReasons.push('APPLICATIONS_UPDATED');
  }

  return {
    isStale: staleReasons.length > 0,
    staleReasons,
  };
}

@Injectable()
export class RegistrationAiReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aiServiceClient: AiServiceClient,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async reviewCategoryPendingRegistrations(
    categoryId: number,
    actor: { id: number; role: Role; status?: UserStatus },
  ) {
    this.assertOrganizerOrAdmin(actor);

    const category = await this.getAuthorizedCategory(categoryId, actor);
    const tournament = category.tournament;

    // Phase 3 guardrail 1: DB-backed per-category cooldown (429 Too Many Requests)
    const cooldownSeconds = parseNonNegativeInt(
      this.config?.get<string>('AI002_COOLDOWN_SECONDS'),
      DEFAULT_COOLDOWN_SECONDS,
    );
    if (cooldownSeconds > 0) {
      const latestReview =
        await this.prisma.client.registrationAIReview.findFirst({
          where: {
            registration: {
              team: { categoryId: category.id },
            },
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true, createdAt: true },
        });
      if (latestReview) {
        const elapsedSeconds = Math.floor(
          (Date.now() - latestReview.createdAt.getTime()) / 1000,
        );
        if (elapsedSeconds < cooldownSeconds) {
          const waitSeconds = cooldownSeconds - elapsedSeconds;
          throw new TooManyRequestsException(
            `Vui lòng chờ ${waitSeconds} giây trước khi chạy lại AI đánh giá hồ sơ cho hạng mục này (giới hạn ${cooldownSeconds} giây/lần).`,
          );
        }
      }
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

    // Phase 3 guardrail 2: max pending registrations per AI002 run
    const maxRegistrations = parseNonNegativeInt(
      this.config?.get<string>('AI002_MAX_REGISTRATIONS'),
      DEFAULT_MAX_REGISTRATIONS,
    );
    if (
      maxRegistrations > 0 &&
      validPendingRegistrations.length > maxRegistrations
    ) {
      throw new BadRequestException(
        `Hạng mục hiện có ${validPendingRegistrations.length} hồ sơ chờ duyệt, vượt quá giới hạn tối đa ${maxRegistrations} hồ sơ cho một lần chạy AI002. Vui lòng xử lý bớt trước khi chạy lại.`,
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

  // ==================== PHASE 3: LỊCH SỬ AI REVIEW & IS_STALE ====================

  async listCategoryReviewRuns(
    categoryId: number,
    actor: { id: number; role: Role; status?: UserStatus },
    query: CategoryAiReviewListQueryDto,
  ) {
    this.assertOrganizerOrAdmin(actor);
    const category = await this.getAuthorizedCategory(categoryId, actor);

    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 10, 50);

    const reviews = await this.prisma.client.registrationAIReview.findMany({
      where: {
        registration: {
          team: { categoryId: category.id },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        requestedBy: { select: { id: true, name: true } },
        registration: {
          select: {
            id: true,
            teamId: true,
            status: true,
            updatedAt: true,
            team: {
              select: { id: true, name: true, tag: true, status: true },
            },
          },
        },
      },
    });

    // Group per-registration records by requestId into category review runs
    const runOrder: string[] = [];
    const grouped = new Map<string, typeof reviews>();
    for (const review of reviews) {
      const key = review.requestId ?? `legacy-${review.id}`;
      let list = grouped.get(key);
      if (!list) {
        list = [];
        grouped.set(key, list);
        runOrder.push(key);
      }
      list.push(review);
    }

    const total = runOrder.length;
    const pagedKeys = runOrder.slice((page - 1) * limit, page * limit);
    const pagedReviews = pagedKeys.flatMap((key) => grouped.get(key) ?? []);

    const liveContext =
      pagedReviews.length > 0
        ? await this.loadLiveCategoryStaleContext(category, pagedReviews)
        : null;

    const items = pagedKeys.map((key) => {
      const group = grouped.get(key)!;
      const first = group[0];
      const meta = (first.metadata as any) ?? {};
      const stale = liveContext
        ? computeRunStaleState(first.createdAt, group, liveContext)
        : { isStale: false, staleReasons: [] as Ai002StaleReason[] };

      const sortedTeams = [...group].sort((a, b) => {
        const rankA = (a.findings as any)?.rank ?? 9999;
        const rankB = (b.findings as any)?.rank ?? 9999;
        return rankA - rankB;
      });

      const recommendedApproveCount = group.filter(
        (r) => r.recommendation === AIReviewRecommendation.APPROVE,
      ).length;
      const reviewCount = group.filter(
        (r) => r.recommendation === AIReviewRecommendation.REVIEW,
      ).length;
      const rejectCount = group.filter(
        (r) => r.recommendation === AIReviewRecommendation.REJECT,
      ).length;

      return {
        requestId: first.requestId ?? key,
        createdAt: first.createdAt.toISOString(),
        requestedBy: first.requestedBy,
        provider: first.provider,
        modelName: first.modelName,
        evaluationMode: meta.evaluationMode ?? null,
        fallbackUsed: Boolean(meta.fallbackUsed),
        primaryProvider: meta.primaryProvider ?? null,
        durationMs: meta.durationMs ?? null,
        usage: meta.usage ?? null,
        summary: meta.categorySummary ?? first.summary,
        evaluatedCount: group.length,
        recommendedApproveCount,
        reviewCount,
        rejectCount,
        isStale: stale.isStale,
        staleReasons: stale.staleReasons,
        teams: sortedTeams.map((review) => ({
          reviewId: review.id,
          registrationId: review.registrationId,
          teamId: review.registration.team.id,
          teamName: review.registration.team.name,
          teamTag: review.registration.team.tag,
          liveRegistrationStatus: review.registration.status,
          liveTeamStatus: review.registration.team.status,
          rank: (review.findings as any)?.rank ?? null,
          fitScore: (review.findings as any)?.fitScore ?? null,
          recommendation: review.recommendation,
          confidence: review.confidence,
        })),
      };
    });

    return {
      category: {
        id: category.id,
        name: category.name,
        maxTeams: category.maxTeams ?? null,
      },
      items,
      total,
      page,
      limit,
    };
  }

  async getCategoryReviewRunByRequestId(
    categoryId: number,
    requestId: string,
    actor: { id: number; role: Role; status?: UserStatus },
  ) {
    this.assertOrganizerOrAdmin(actor);
    const category = await this.getAuthorizedCategory(categoryId, actor);

    const reviews = await this.prisma.client.registrationAIReview.findMany({
      where: {
        requestId,
        registration: {
          team: { categoryId: category.id },
        },
      },
      orderBy: { id: 'asc' },
      include: {
        requestedBy: { select: { id: true, name: true } },
        registration: {
          select: {
            id: true,
            teamId: true,
            status: true,
            submittedAt: true,
            updatedAt: true,
            team: {
              select: {
                id: true,
                name: true,
                tag: true,
                status: true,
                members: {
                  where: { leftAt: null },
                  select: {
                    userId: true,
                    user: { select: { id: true, name: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (reviews.length === 0) {
      throw new NotFoundException(
        'Không tìm thấy lần chạy AI đánh giá hồ sơ này trong hạng mục.',
      );
    }

    const liveContext = await this.loadLiveCategoryStaleContext(
      category,
      reviews,
    );
    const first = reviews[0];
    const meta = (first.metadata as any) ?? {};
    const firstFindings = (first.findings as any) ?? {};
    const stale = computeRunStaleState(first.createdAt, reviews, liveContext);

    // Collect user names for both live members and historical memberAssessments
    const allAssessmentUserIds: number[] = Array.from(
      new Set<number>(
        reviews.flatMap((review) =>
          Array.isArray((review.findings as any)?.memberAssessments)
            ? (review.findings as any).memberAssessments.map(
                (m: any) => Number(m.userId),
              )
            : [],
        ),
      ),
    ).filter((uid) => Number.isFinite(uid));

    const memberDisplayById = new Map<number, { id: number; name: string }>();
    for (const review of reviews) {
      for (const member of review.registration.team.members) {
        memberDisplayById.set(member.user.id, {
          id: member.user.id,
          name: member.user.name,
        });
      }
    }
    const missingUserIds = allAssessmentUserIds.filter(
      (uid) => !memberDisplayById.has(uid),
    );
    if (missingUserIds.length > 0) {
      const users = await this.prisma.client.user.findMany({
        where: { id: { in: missingUserIds } },
        select: { id: true, name: true },
      });
      for (const user of users) {
        memberDisplayById.set(user.id, { id: user.id, name: user.name });
      }
    }

    const sortedReviews = [...reviews].sort((a, b) => {
      const rankA = (a.findings as any)?.rank ?? 9999;
      const rankB = (b.findings as any)?.rank ?? 9999;
      return rankA - rankB;
    });

    const recommendedApproveCount = reviews.filter(
      (r) => r.recommendation === AIReviewRecommendation.APPROVE,
    ).length;
    const reviewCount = reviews.filter(
      (r) => r.recommendation === AIReviewRecommendation.REVIEW,
    ).length;
    const rejectCount = reviews.filter(
      (r) => r.recommendation === AIReviewRecommendation.REJECT,
    ).length;

    return {
      requestId: first.requestId,
      decisionNote:
        'Kết quả AI chỉ mang tính tham khảo và xếp hạng đề xuất; Ban tổ chức là người quyết định duyệt/từ chối cuối cùng.',
      createdAt: first.createdAt.toISOString(),
      requestedBy: first.requestedBy,
      isStale: stale.isStale,
      staleReasons: stale.staleReasons,
      tournament: {
        id: category.tournament.id,
        name: category.tournament.name,
        status: category.tournament.status,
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
        maxTeams: category.maxTeams ?? null,
        liveAcceptedTeamsCount: liveContext.liveAcceptedTeamsCount,
        liveRemainingSlots:
          category.maxTeams !== null
            ? Math.max(0, category.maxTeams - liveContext.liveAcceptedTeamsCount)
            : null,
      },
      summary: meta.categorySummary ?? first.summary,
      evaluationMode: meta.evaluationMode ?? null,
      recommendedApproveCount,
      reviewCount,
      rejectCount,
      ruleDocumentReferences: firstFindings.ruleDocumentReferences ?? [],
      execution: {
        service: 'gametour-ai-service',
        provider: first.provider,
        model: first.modelName,
        durationMs: meta.durationMs ?? null,
        usage: meta.usage ?? null,
        fallbackUsed: Boolean(meta.fallbackUsed),
        primaryProvider: meta.primaryProvider ?? null,
      },
      items: sortedReviews.map((review) => {
        const findings = (review.findings as any) ?? {};
        const rMeta = (review.metadata as any) ?? {};
        const memberAssessments = Array.isArray(findings.memberAssessments)
          ? findings.memberAssessments.map((assessment: any) => ({
              ...assessment,
              member: memberDisplayById.get(assessment.userId) ?? {
                id: assessment.userId,
                name: `User #${assessment.userId}`,
              },
            }))
          : [];

        return {
          reviewId: review.id,
          registrationId: review.registrationId,
          registrationStatus: review.registration.status,
          submittedAt: review.registration.submittedAt.toISOString(),
          team: {
            id: review.registration.team.id,
            name: review.registration.team.name,
            tag: review.registration.team.tag,
            status: review.registration.team.status,
            liveActiveMemberCount: review.registration.team.members.length,
          },
          rank: findings.rank ?? null,
          fitScore: findings.fitScore ?? null,
          recommendation: review.recommendation,
          confidence: review.confidence,
          confidenceLevel: rMeta.confidenceLevel ?? null,
          reason: review.summary,
          strengths: findings.strengths ?? [],
          risks: findings.risks ?? [],
          suggestedActionsForBtc: findings.suggestedActionsForBtc ?? [],
          componentBreakdown: findings.componentBreakdown ?? null,
          eligibilityRuleChecks: findings.eligibilityRuleChecks ?? [],
          memberAssessments,
        };
      }),
    };
  }

  private async getAuthorizedCategory(
    categoryId: number,
    actor: { id: number; role: Role },
  ) {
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
            updatedAt: true,
          },
        },
      },
    });

    if (!category) {
      throw new NotFoundException('Không tìm thấy hạng mục.');
    }

    if (
      actor.role !== Role.ADMIN &&
      category.tournament.organizerId !== actor.id
    ) {
      throw new ForbiddenException(
        'Bạn không có quyền truy cập dữ liệu AI đánh giá hồ sơ của giải đấu này.',
      );
    }

    return category;
  }

  private async loadLiveCategoryStaleContext(
    category: any,
    reviews: Array<{
      registrationId: number;
      metadata: any;
      registration?: {
        id: number;
        teamId: number;
        status: RegistrationStatus;
        updatedAt?: Date;
      } | null;
    }>,
  ): Promise<LiveCategoryStaleContext> {
    const teamIds: number[] = Array.from(
      new Set<number>(
        reviews
          .map((r) => r.registration?.teamId)
          .filter((id): id is number => typeof id === 'number'),
      ),
    );
    const trackedMemberIds: number[] = Array.from(
      new Set<number>(
        reviews.flatMap((r) =>
          Array.isArray(r.metadata?.snapshot?.activeMemberUserIds)
            ? (r.metadata.snapshot.activeMemberUserIds as number[])
            : [],
        ),
      ),
    );

    const [
      livePendingRegs,
      liveAcceptedTeamsCount,
      liveTeamMembers,
      liveProfiles,
      liveRuleDocs,
    ] = await Promise.all([
      this.prisma.client.registration.findMany({
        where: {
          status: RegistrationStatus.PENDING,
          team: { categoryId: category.id },
        },
        select: { id: true },
      }),
      this.prisma.client.team.count({
        where: {
          categoryId: category.id,
          status: TeamStatus.ACCEPTED,
        },
      }),
      teamIds.length > 0
        ? this.prisma.client.teamMember.findMany({
            where: { teamId: { in: teamIds }, leftAt: null },
            select: { teamId: true, userId: true },
          })
        : Promise.resolve([]),
      trackedMemberIds.length > 0
        ? this.prisma.client.playerRating.findMany({
            where: {
              userId: { in: trackedMemberIds },
              gameId: category.game.id,
            },
            select: { userId: true, updatedAt: true },
          })
        : Promise.resolve([]),
      this.prisma.client.ruleDocument.findMany({
        where: {
          tournamentId: category.tournament.id,
          OR: [{ categoryId: null }, { categoryId: category.id }],
        },
        select: { updatedAt: true },
      }),
    ]);

    const liveRosterUserIdsByTeamId = new Map<number, number[]>();
    for (const teamId of teamIds) {
      liveRosterUserIdsByTeamId.set(teamId, []);
    }
    for (const member of liveTeamMembers) {
      const list = liveRosterUserIdsByTeamId.get(member.teamId) ?? [];
      list.push(member.userId);
      liveRosterUserIdsByTeamId.set(member.teamId, list);
    }

    const liveRegStatusByRegId = new Map<number, RegistrationStatus>();
    const liveRegUpdatedAtByRegId = new Map<number, number>();
    for (const review of reviews) {
      if (review.registration) {
        liveRegStatusByRegId.set(
          review.registrationId,
          review.registration.status,
        );
        if (review.registration.updatedAt) {
          liveRegUpdatedAtByRegId.set(
            review.registrationId,
            review.registration.updatedAt.getTime(),
          );
        }
      }
    }

    const liveProfileTimestampByUserId = new Map<number, number>();
    for (const profile of liveProfiles) {
      liveProfileTimestampByUserId.set(
        profile.userId,
        profile.updatedAt.getTime(),
      );
    }

    const ruleTimestamps: number[] = [
      category.updatedAt ? new Date(category.updatedAt).getTime() : 0,
      ...(category.eligibilityRules ?? []).map((r: any) =>
        r.updatedAt ? new Date(r.updatedAt).getTime() : 0,
      ),
      ...liveRuleDocs.map((d: any) =>
        d.updatedAt ? new Date(d.updatedAt).getTime() : 0,
      ),
    ];

    return {
      livePendingRegIds: livePendingRegs.map((r: any) => r.id),
      liveAcceptedTeamsCount,
      liveMaxTeams: category.maxTeams ?? null,
      liveRosterUserIdsByTeamId,
      liveRegStatusByRegId,
      liveRegUpdatedAtByRegId,
      liveProfileTimestampByUserId,
      latestRuleOrCategoryUpdatedAtMs: Math.max(0, ...ruleTimestamps),
    };
  }

  private assertOrganizerOrAdmin(actor: {
    id: number;
    role: Role;
    status?: UserStatus;
  }) {
    if (actor.role !== Role.BTC && actor.role !== Role.ADMIN) {
      throw new ForbiddenException(
        'Chỉ Ban tổ chức hoặc Quản trị viên mới có quyền truy cập AI đánh giá hồ sơ.',
      );
    }
    if (actor.status !== undefined && actor.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException(
        'Tài khoản không ở trạng thái hoạt động để thực hiện thao tác này.',
      );
    }
  }
}
