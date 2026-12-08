import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import {
  AI001_CONTRACT_VERSION,
  AI001_TASK_CODE,
  Ai001CandidateInput,
  Ai001CandidateRankingInput,
  Ai001CandidateRankingResult,
  Ai001EligibilityStatus,
  Ai001RankedCandidate,
  buildMissingGameProfileNotice,
  validateAi001Input,
} from '../../../ai-contracts/ai001-candidate-ranking.contract';
import {
  AiTaskContext,
  AiTaskHandler,
} from '../../../ai-contracts/ai-service.contract';
import { AI_PROVIDER, AiProvider } from '../../core/ai-provider.port';
import { validateAndMergeAi001LlmOutput } from './ai001-llm-output.validator';
import { buildAi001HybridPrompts } from './ai001-prompt.builder';
import { evaluateCandidateRatingSources } from './rating-evidence.evaluator';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface CandidateScoringDraft {
  candidate: Ai001CandidateInput;
  eligibilityTier: number;
  hardIneligible: boolean;
  ranked: Omit<Ai001RankedCandidate, 'rank'>;
}

@Injectable()
export class Ai001CandidateRankingHandler
  implements AiTaskHandler<Ai001CandidateRankingInput, Ai001CandidateRankingResult>
{
  readonly taskCode = AI001_TASK_CODE;
  readonly contractVersion = AI001_CONTRACT_VERSION;
  readonly description =
    'Đánh giá mức phù hợp và xếp hạng ứng viên xin gia nhập đội (AI001 - hỗ trợ rule-based baseline và Hybrid LLM).';
  readonly provider = 'rule-based-baseline';
  readonly model = 'ai001-deterministic-v1';

  constructor(
    @Optional()
    @Inject(AI_PROVIDER)
    private readonly aiProvider?: AiProvider,
  ) {}

  async execute(
    rawInput: Ai001CandidateRankingInput,
    context: AiTaskContext,
  ): Promise<Ai001CandidateRankingResult> {
    let input: Ai001CandidateRankingInput;
    try {
      input = validateAi001Input(rawInput);
    } catch (error: any) {
      throw new BadRequestException(
        error?.message || 'Invalid AI001 input payload.',
      );
    }

    const drafts = input.candidates.map((candidate) =>
      this.scoreCandidate(candidate, input),
    );
    const hardIneligibleIds = new Set(
      drafts
        .filter((draft) => draft.hardIneligible)
        .map((draft) => draft.candidate.joinRequestId),
    );

    drafts.sort((a, b) => {
      if (a.eligibilityTier !== b.eligibilityTier) {
        return a.eligibilityTier - b.eligibilityTier;
      }
      if (b.ranked.score !== a.ranked.score) {
        return b.ranked.score - a.ranked.score;
      }
      if (b.ranked.confidence !== a.ranked.confidence) {
        return b.ranked.confidence - a.ranked.confidence;
      }
      const timeA = Date.parse(a.candidate.requestedAt);
      const timeB = Date.parse(b.candidate.requestedAt);
      if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
        return timeA - timeB;
      }
      return a.candidate.joinRequestId - b.candidate.joinRequestId;
    });

    const rankedCandidates: Ai001RankedCandidate[] = drafts.map((draft, idx) => ({
      ...draft.ranked,
      rank: idx + 1,
    }));

    const eligibleCount = rankedCandidates.filter(
      (item) => item.eligibilityStatus === 'ELIGIBLE',
    ).length;
    const warningCount = rankedCandidates.filter(
      (item) => item.eligibilityStatus === 'WARNING',
    ).length;
    const missingProfileCount = input.candidates.filter(
      (candidate) => !candidate.hasActiveProfile || !candidate.profile,
    ).length;

    const summaryParts = [
      `Đã đánh giá ${rankedCandidates.length} ứng viên đang chờ cho đội ${input.team.name} (${input.game.name}, còn ${input.team.openSlots} vị trí trống)`,
      `${eligibleCount} ứng viên đủ điều kiện rõ ràng`,
    ];
    if (warningCount > 0) {
      summaryParts.push(`${warningCount} ứng viên cần kiểm tra thêm độ tin cậy/dữ liệu`);
    }
    if (missingProfileCount > 0) {
      summaryParts.push(
        `${missingProfileCount} ứng viên chưa tạo profile cho tựa game ${input.game.name}`,
      );
    }

    const baselineResult: Ai001CandidateRankingResult = {
      evaluatedAt: input.evaluatedAt,
      evaluationMode: 'RULE_BASED_BASELINE',
      summary: `${summaryParts.join('; ')}.`,
      missingProfileCount,
      rankedCandidates,
    };

    if (!this.aiProvider || !this.aiProvider.isConfigured()) {
      context.setExecutionMeta?.({
        provider: this.provider,
        model: this.model,
      });
      return baselineResult;
    }

    const { systemPrompt, userPrompt } = buildAi001HybridPrompts(
      input,
      baselineResult,
      hardIneligibleIds,
    );

    const completion = await this.aiProvider.complete<unknown>({
      taskCode: this.taskCode,
      contractVersion: this.contractVersion,
      requestId: context.requestId,
      systemPrompt,
      userPrompt,
    });

    const hybridResult = validateAndMergeAi001LlmOutput(
      completion.result,
      input,
      baselineResult,
      hardIneligibleIds,
    );

    context.setExecutionMeta?.({
      provider: completion.provider,
      model: completion.model,
      usage: completion.usage,
      ...(completion.fallbackUsed
        ? {
            fallbackUsed: true,
            primaryProvider: completion.primaryProvider ?? null,
          }
        : {}),
    });

    return hybridResult;
  }

  private scoreCandidate(
    candidate: Ai001CandidateInput,
    input: Ai001CandidateRankingInput,
  ): CandidateScoringDraft {
    const ratingEval = evaluateCandidateRatingSources(
      candidate,
      input.evaluatedAt,
    );

    if (!candidate.hasActiveProfile || !candidate.profile) {
      const notice = buildMissingGameProfileNotice(input.game.name);
      const strengths: string[] = [];
      if (candidate.message && candidate.message.trim().length > 0) {
        strengths.push('Ứng viên có gửi lời nhắn giới thiệu khi xin gia nhập đội.');
      }

      return {
        candidate,
        eligibilityTier: 3,
        hardIneligible: true,
        ranked: {
          joinRequestId: candidate.joinRequestId,
          score: 0,
          confidence: ratingEval.confidence,
          confidenceLevel: ratingEval.confidenceLevel,
          preferredRatingSource: 'INSUFFICIENT_DATA',
          eligibilityStatus: 'INELIGIBLE',
          profileActionNotice: notice,
          reason: notice,
          strengths,
          risks: [
            `Chưa tạo profile cho tựa game ${input.game.name}.`,
            'Đội không thể đăng ký hạng mục nếu thành viên thiếu hồ sơ game đang hoạt động.',
          ],
          ratingAssessment: ratingEval.ratingAssessment,
          componentBreakdown: {
            effectiveSkillSignal: null,
            categoryEligibilityFit: 0,
            teamCompatibilityFit: 0,
            evidenceReliabilityFit: round2(ratingEval.confidence * 100),
          },
        },
      };
    }

    const profile = candidate.profile;
    const strengths = [...ratingEval.strengths];
    const risks = [...ratingEval.risks];

    // 1. Category rank bounds & profile completeness
    const { rankMin, rankMax } = input.category;
    const hasRankBounds = Boolean(rankMin || rankMax);
    let rankBoundsStatus: 'OK' | 'MISSING_RANK' | 'OUT_OF_BOUNDS' = 'OK';
    let rankBoundReason = '';

    if (hasRankBounds) {
      if (!profile.currentRank) {
        rankBoundsStatus = 'MISSING_RANK';
        rankBoundReason =
          'Hạng mục yêu cầu kiểm tra khoảng rank nhưng hồ sơ ứng viên chưa có rank hiện tại.';
      } else if (rankMin && profile.currentRank.sortOrder < rankMin.sortOrder) {
        rankBoundsStatus = 'OUT_OF_BOUNDS';
        rankBoundReason = `Rank hiện tại (${profile.currentRank.name}) thấp hơn mức tối thiểu của hạng mục (${rankMin.name}).`;
      } else if (rankMax && profile.currentRank.sortOrder > rankMax.sortOrder) {
        rankBoundsStatus = 'OUT_OF_BOUNDS';
        rankBoundReason = `Rank hiện tại (${profile.currentRank.name}) cao hơn mức tối đa của hạng mục (${rankMax.name}).`;
      } else {
        strengths.push(
          `Rank ${profile.currentRank.name} nằm đúng khoảng yêu cầu của hạng mục.`,
        );
      }
    } else if (profile.currentRank) {
      strengths.push(`Đã khai báo rank hiện tại: ${profile.currentRank.name}.`);
    }

    let profileFieldScore = 0;
    if (profile.currentRank) profileFieldScore += 25;
    if (profile.yearsPlaying !== null) profileFieldScore += 25;
    if (profile.matchesPlayed !== null) profileFieldScore += 25;
    if (profile.winRate !== null) profileFieldScore += 25;

    let categoryEligibilityFit: number;
    let eligibilityStatus: Ai001EligibilityStatus;
    let eligibilityTier: number;

    if (rankBoundsStatus !== 'OK') {
      eligibilityStatus = 'INELIGIBLE';
      eligibilityTier = 2;
      categoryEligibilityFit = rankBoundsStatus === 'MISSING_RANK' ? 20 : 15;
      risks.unshift(rankBoundReason);
    } else if (
      ratingEval.effectiveSkillSignal === null ||
      ratingEval.confidenceLevel === 'LOW'
    ) {
      eligibilityStatus = 'WARNING';
      eligibilityTier = 1;
      categoryEligibilityFit = round2(70 + profileFieldScore * 0.25);
    } else {
      eligibilityStatus = 'ELIGIBLE';
      eligibilityTier = 0;
      categoryEligibilityFit = round2(75 + profileFieldScore * 0.25);
    }

    // 2. Team compatibility (how candidate aligns with existing roster + communication)
    const effectiveSkill = ratingEval.effectiveSkillSignal ?? 50;
    const rosterAnchor =
      input.team.rosterSummary.averageSystemRating ??
      input.team.rosterSummary.averageGameRating;

    let teamCompatibilityFit = 72;
    if (rosterAnchor !== null) {
      const delta = effectiveSkill - rosterAnchor;
      if (delta >= -12 && delta <= 18) {
        teamCompatibilityFit = 90 - Math.abs(delta) * 0.4;
        strengths.push(
          'Mức trình độ tương thích tốt với mặt bằng roster hiện tại của đội.',
        );
      } else if (delta > 18) {
        // Much higher than roster: strong contributor, slight cohesion gap risk
        teamCompatibilityFit = clamp(82 - (delta - 18) * 0.35, 65, 82);
        strengths.push('Có thể bổ sung thêm sức mạnh vượt trội so với mặt bằng đội.');
      } else {
        // Below roster average
        teamCompatibilityFit = clamp(78 - Math.abs(delta + 12) * 1.1, 35, 78);
        risks.push(
          'Mức rating ước tính đang thấp hơn đáng kể so với mặt bằng roster hiện tại.',
        );
      }
    }

    if (candidate.message && candidate.message.trim().length >= 10) {
      teamCompatibilityFit = clamp(teamCompatibilityFit + 5, 0, 100);
      strengths.push('Có lời nhắn xin gia nhập rõ ràng giúp captain hiểu thêm mục tiêu.');
    }
    teamCompatibilityFit = round2(teamCompatibilityFit);

    // 3. Evidence reliability fit (used as a 10% factor so verified/fresh data breaks ties fairly)
    const evidenceReliabilityFit = round2(ratingEval.confidence * 100);

    // 4. Overall fit score (0..100)
    const rawScore =
      0.45 * effectiveSkill +
      0.25 * categoryEligibilityFit +
      0.2 * teamCompatibilityFit +
      0.1 * evidenceReliabilityFit;

    const score =
      eligibilityStatus === 'INELIGIBLE'
        ? round2(clamp(rawScore * 0.35, 5, 39.99))
        : round2(clamp(rawScore, 0, 100));

    const reasonParts: string[] = [];
    if (eligibilityStatus === 'INELIGIBLE') {
      reasonParts.push(`Không đáp ứng điều kiện hạng mục: ${rankBoundReason}`);
    } else if (eligibilityStatus === 'WARNING') {
      reasonParts.push(
        `Đáp ứng điều kiện cơ bản nhưng độ tin cậy dữ liệu thấp (${Math.round(ratingEval.confidence * 100)}%).`,
      );
    } else {
      reasonParts.push(
        `Phù hợp với yêu cầu hạng mục (điểm phù hợp ${score}/100, độ tin cậy ${Math.round(ratingEval.confidence * 100)}%).`,
      );
    }
    reasonParts.push(ratingEval.ratingAssessment.explanation);

    return {
      candidate,
      eligibilityTier,
      hardIneligible: rankBoundsStatus !== 'OK',
      ranked: {
        joinRequestId: candidate.joinRequestId,
        score,
        confidence: ratingEval.confidence,
        confidenceLevel: ratingEval.confidenceLevel,
        preferredRatingSource: ratingEval.preferredRatingSource,
        eligibilityStatus,
        profileActionNotice: null,
        reason: reasonParts.join(' '),
        strengths,
        risks,
        ratingAssessment: ratingEval.ratingAssessment,
        componentBreakdown: {
          effectiveSkillSignal: ratingEval.effectiveSkillSignal,
          categoryEligibilityFit,
          teamCompatibilityFit,
          evidenceReliabilityFit,
        },
      },
    };
  }
}
