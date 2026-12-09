import { BadGatewayException } from '@nestjs/common';
import {
  AI002_RECOMMENDATIONS,
  AI002_RULE_CHECK_STATUSES,
  Ai002CategoryRegistrationReviewInput,
  Ai002CategoryRegistrationReviewResult,
  Ai002EligibilityRuleCheckItem,
  Ai002RankedRegistrationItem,
  Ai002Recommendation,
  Ai002RuleCheckStatus,
  Ai002RuleDocumentReference,
  validateAi002Result,
} from '../../../ai-contracts/ai002-registration-review.contract';
import { toSharedConfidenceLevel } from '../../shared/rating-evidence.evaluator';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeStringArray(
  value: unknown,
  fieldName: string,
  fallback: string[],
): string[] {
  if (value === undefined || value === null) return fallback;
  if (!Array.isArray(value)) {
    throw new BadGatewayException(
      `AI002 LLM output field "${fieldName}" must be an array of strings.`,
    );
  }
  const normalized: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      throw new BadGatewayException(
        `AI002 LLM output field "${fieldName}" must contain only strings.`,
      );
    }
    const trimmed = entry.trim();
    if (trimmed) normalized.push(trimmed);
  }
  return normalized.slice(0, 8);
}

function mergeRuleDocumentReferences(
  rawNotes: unknown,
  baselineReferences: Ai002RuleDocumentReference[],
): Ai002RuleDocumentReference[] {
  if (!Array.isArray(rawNotes) || baselineReferences.length === 0) {
    return baselineReferences;
  }

  const notesByKey = new Map<
    string,
    { status: Ai002RuleCheckStatus; note: string }
  >();
  for (const entry of rawNotes) {
    if (!isObject(entry) || typeof entry.documentId !== 'number') continue;
    const chunkId =
      typeof entry.chunkId === 'number' ? entry.chunkId : null;
    const status = entry.status;
    const note =
      typeof entry.note === 'string' && entry.note.trim()
        ? entry.note.trim()
        : null;
    if (
      !note ||
      typeof status !== 'string' ||
      !(AI002_RULE_CHECK_STATUSES as readonly string[]).includes(status)
    ) {
      continue;
    }
    notesByKey.set(`${entry.documentId}:${chunkId ?? 'null'}`, {
      status: status as Ai002RuleCheckStatus,
      note,
    });
  }

  return baselineReferences.map((ref) => {
    const matched = notesByKey.get(
      `${ref.documentId}:${ref.chunkId ?? 'null'}`,
    );
    if (!matched) return ref;
    // Unprocessed document (chunkId === null) must never be claimed as PASS
    const safeStatus: Ai002RuleCheckStatus =
      ref.chunkId === null && matched.status === 'PASS'
        ? 'NEEDS_MANUAL_CHECK'
        : matched.status;
    return {
      ...ref,
      status: safeStatus,
      note: matched.note,
    };
  });
}

function validateAndMergeRuleChecks(
  rawChecks: unknown,
  input: Ai002CategoryRegistrationReviewInput,
  baselineChecks: Ai002EligibilityRuleCheckItem[],
  registrationId: number,
): Ai002EligibilityRuleCheckItem[] {
  const expectedRules = input.category.eligibilityRules;
  if (expectedRules.length === 0) {
    return [];
  }

  if (rawChecks === undefined || rawChecks === null) {
    return baselineChecks;
  }
  if (!Array.isArray(rawChecks)) {
    throw new BadGatewayException(
      `AI002 LLM output eligibilityRuleChecks must be an array for registration ${registrationId}.`,
    );
  }

  const ruleMetaById = new Map(expectedRules.map((rule) => [rule.id, rule]));
  const baselineByRuleId = new Map(
    baselineChecks.map((check) => [check.ruleId, check]),
  );
  const llmByRuleId = new Map<number, Ai002EligibilityRuleCheckItem>();

  for (const rawCheck of rawChecks) {
    if (!isObject(rawCheck) || typeof rawCheck.ruleId !== 'number') {
      throw new BadGatewayException(
        `AI002 LLM returned an invalid eligibilityRuleCheck for registration ${registrationId}.`,
      );
    }
    const ruleMeta = ruleMetaById.get(rawCheck.ruleId);
    if (!ruleMeta) {
      throw new BadGatewayException(
        `AI002 LLM hallucinated unknown ruleId ${rawCheck.ruleId} for registration ${registrationId}.`,
      );
    }
    if (llmByRuleId.has(rawCheck.ruleId)) {
      throw new BadGatewayException(
        `AI002 LLM returned duplicate ruleId ${rawCheck.ruleId} for registration ${registrationId}.`,
      );
    }

    const status = rawCheck.status;
    if (
      typeof status !== 'string' ||
      !(AI002_RULE_CHECK_STATUSES as readonly string[]).includes(status)
    ) {
      throw new BadGatewayException(
        `AI002 LLM returned invalid rule status "${String(status)}" for ruleId ${rawCheck.ruleId}.`,
      );
    }

    const baselineCheck = baselineByRuleId.get(rawCheck.ruleId);
    const detail =
      typeof rawCheck.detail === 'string' && rawCheck.detail.trim()
        ? rawCheck.detail.trim()
        : (baselineCheck?.detail ?? 'Cần BTC đối chiếu theo hồ sơ.');
    const rawEvidence =
      typeof rawCheck.evidenceFromApplication === 'string'
        ? rawCheck.evidenceFromApplication.trim()
        : '';
    const evidenceFromApplication =
      rawEvidence && !['null', 'none', 'n/a'].includes(rawEvidence.toLowerCase())
        ? rawEvidence
        : null;

    // Ground ruleName and isRequired strictly from DB input (never let LLM mutate them)
    llmByRuleId.set(rawCheck.ruleId, {
      ruleId: ruleMeta.id,
      ruleName: ruleMeta.name,
      isRequired: ruleMeta.isRequired,
      status: status as Ai002RuleCheckStatus,
      detail,
      evidenceFromApplication,
    });
  }

  // Keep deterministic rule ordering; fall back per-rule only if LLM omitted an optional check
  return expectedRules.map((rule) => {
    const fromLlm = llmByRuleId.get(rule.id);
    if (fromLlm) return fromLlm;
    const fromBase = baselineByRuleId.get(rule.id);
    if (fromBase) return fromBase;
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      isRequired: rule.isRequired,
      status: 'NEEDS_MANUAL_CHECK',
      detail: 'Cần BTC đối chiếu trực tiếp với hồ sơ đăng ký.',
      evidenceFromApplication: null,
    };
  });
}

export function validateAndMergeAi002LlmOutput(
  rawLlmOutput: unknown,
  input: Ai002CategoryRegistrationReviewInput,
  baselineResult: Ai002CategoryRegistrationReviewResult,
  defensiveViolationRegIds: Set<number>,
  seriousSoftRiskRegIds: Set<number>,
): Ai002CategoryRegistrationReviewResult {
  if (!isObject(rawLlmOutput)) {
    throw new BadGatewayException('AI002 LLM output must be a JSON object.');
  }

  const summary =
    typeof rawLlmOutput.summary === 'string' && rawLlmOutput.summary.trim()
      ? rawLlmOutput.summary.trim()
      : null;
  if (!summary) {
    throw new BadGatewayException(
      'AI002 LLM output must include a non-empty summary.',
    );
  }

  if (!Array.isArray(rawLlmOutput.rankedRegistrations)) {
    throw new BadGatewayException(
      'AI002 LLM output must include rankedRegistrations array.',
    );
  }

  const expectedCount = input.registrations.length;
  if (rawLlmOutput.rankedRegistrations.length !== expectedCount) {
    throw new BadGatewayException(
      `AI002 LLM returned ${rawLlmOutput.rankedRegistrations.length} registrations, expected ${expectedCount}.`,
    );
  }

  const inputByRegId = new Map(
    input.registrations.map((reg) => [reg.registrationId, reg]),
  );
  const baselineByRegId = new Map(
    baselineResult.rankedRegistrations.map((item) => [item.registrationId, item]),
  );

  const seenRegIds = new Set<number>();
  const seenRanks = new Set<number>();
  const mergedItems: Ai002RankedRegistrationItem[] = [];

  for (const rawItem of rawLlmOutput.rankedRegistrations) {
    if (!isObject(rawItem)) {
      throw new BadGatewayException(
        'Each item in AI002 LLM rankedRegistrations must be an object.',
      );
    }

    const registrationId = rawItem.registrationId;
    if (
      typeof registrationId !== 'number' ||
      !inputByRegId.has(registrationId)
    ) {
      throw new BadGatewayException(
        `AI002 LLM returned an unknown registrationId: ${String(registrationId)}.`,
      );
    }
    if (seenRegIds.has(registrationId)) {
      throw new BadGatewayException(
        `AI002 LLM returned duplicate registrationId: ${registrationId}.`,
      );
    }
    seenRegIds.add(registrationId);

    const rank = rawItem.rank;
    if (
      typeof rank !== 'number' ||
      !Number.isInteger(rank) ||
      rank < 1 ||
      rank > expectedCount ||
      seenRanks.has(rank)
    ) {
      throw new BadGatewayException(
        `AI002 LLM returned invalid or duplicate rank: ${String(rank)}.`,
      );
    }
    seenRanks.add(rank);

    const fitScore = rawItem.fitScore;
    if (
      typeof fitScore !== 'number' ||
      !Number.isFinite(fitScore) ||
      fitScore < 0 ||
      fitScore > 100
    ) {
      throw new BadGatewayException(
        `AI002 LLM returned invalid fitScore for registrationId ${registrationId}.`,
      );
    }

    const confidence = rawItem.confidence;
    if (
      typeof confidence !== 'number' ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1
    ) {
      throw new BadGatewayException(
        `AI002 LLM returned invalid confidence for registrationId ${registrationId}.`,
      );
    }

    const rawRecommendation = rawItem.recommendation;
    if (
      typeof rawRecommendation !== 'string' ||
      !(AI002_RECOMMENDATIONS as readonly string[]).includes(rawRecommendation)
    ) {
      throw new BadGatewayException(
        `AI002 LLM returned invalid recommendation for registrationId ${registrationId}.`,
      );
    }

    const reason =
      typeof rawItem.reason === 'string' && rawItem.reason.trim()
        ? rawItem.reason.trim()
        : null;
    if (!reason) {
      throw new BadGatewayException(
        `AI002 LLM returned empty reason for registrationId ${registrationId}.`,
      );
    }

    const regInput = inputByRegId.get(registrationId)!;
    const baselineItem = baselineByRegId.get(registrationId)!;

    // Anti-hallucination hard invariant 1: LLM cannot upgrade defensive violation
    if (
      defensiveViolationRegIds.has(registrationId) &&
      rawRecommendation !== 'REJECT'
    ) {
      throw new BadGatewayException(
        `AI002 LLM violated defensive eligibility invariant for registrationId ${registrationId}.`,
      );
    }

    const eligibilityRuleChecks = validateAndMergeRuleChecks(
      rawItem.eligibilityRuleChecks,
      input,
      baselineItem.eligibilityRuleChecks,
      registrationId,
    );

    const strengths = normalizeStringArray(
      rawItem.strengths,
      'strengths',
      baselineItem.strengths,
    );
    const risks = normalizeStringArray(
      rawItem.risks,
      'risks',
      baselineItem.risks,
    );
    const suggestedActionsForBtc = normalizeStringArray(
      rawItem.suggestedActionsForBtc,
      'suggestedActionsForBtc',
      baselineItem.suggestedActionsForBtc,
    );

    // Anti-hallucination safety clamp 2: never recommend APPROVE when
    // - outside remainingSlots
    // - seriousSoftRisk is flagged by verified code (rating gap >20 / STALE / missing required app info)
    // - any required CategoryEligibilityRule is WARNING or FAIL
    let safeRecommendation = rawRecommendation as Ai002Recommendation;
    const hasRequiredRuleProblem = eligibilityRuleChecks.some(
      (check) =>
        check.isRequired &&
        (check.status === 'FAIL' || check.status === 'WARNING'),
    );
    const remainingSlots = input.category.remainingSlots;

    if (remainingSlots !== null && remainingSlots <= 0) {
      safeRecommendation = 'REJECT';
    } else if (safeRecommendation === 'APPROVE') {
      const exceedsSlots = remainingSlots !== null && rank > remainingSlots;
      if (
        exceedsSlots ||
        seriousSoftRiskRegIds.has(registrationId) ||
        hasRequiredRuleProblem
      ) {
        safeRecommendation = 'REVIEW';
        if (exceedsSlots) {
          suggestedActionsForBtc.unshift(
            `Giữ ở trạng thái cân nhắc dự bị do hạng mục hiện chỉ còn ${remainingSlots} suất trống.`,
          );
        }
      }
    }

    const roundedConfidence = round2(confidence);
    mergedItems.push({
      registrationId,
      teamId: regInput.teamId,
      rank,
      fitScore: defensiveViolationRegIds.has(registrationId)
        ? Math.min(round2(fitScore), 29.99)
        : round2(fitScore),
      recommendation: safeRecommendation,
      confidence: roundedConfidence,
      confidenceLevel: toSharedConfidenceLevel(roundedConfidence),
      reason,
      strengths,
      risks,
      suggestedActionsForBtc: Array.from(new Set(suggestedActionsForBtc)),
      // Always ground quantitative breakdowns & member rating measurements from verified code
      componentBreakdown: baselineItem.componentBreakdown,
      eligibilityRuleChecks,
      memberAssessments: baselineItem.memberAssessments,
    });
  }

  mergedItems.sort((a, b) => a.rank - b.rank);

  // Anti-hallucination hard invariant 3: defensive-violation team must never outrank valid teams
  let seenDefensiveViolation = false;
  for (const item of mergedItems) {
    if (defensiveViolationRegIds.has(item.registrationId)) {
      seenDefensiveViolation = true;
    } else if (seenDefensiveViolation) {
      throw new BadGatewayException(
        'AI002 LLM ranked an ineligible/defensive-violation registration ahead of a valid registration.',
      );
    }
  }

  const recommendedApproveCount = mergedItems.filter(
    (item) => item.recommendation === 'APPROVE',
  ).length;
  const reviewCount = mergedItems.filter(
    (item) => item.recommendation === 'REVIEW',
  ).length;
  const rejectCount = mergedItems.filter(
    (item) => item.recommendation === 'REJECT',
  ).length;

  const mergedRuleDocumentReferences = mergeRuleDocumentReferences(
    rawLlmOutput.ruleDocumentNotes,
    baselineResult.ruleDocumentReferences,
  );

  const finalResult: Ai002CategoryRegistrationReviewResult = {
    evaluatedAt: input.evaluatedAt,
    evaluationMode: 'HYBRID_LLM',
    summary,
    remainingSlots: input.category.remainingSlots,
    recommendedApproveCount,
    reviewCount,
    rejectCount,
    ruleDocumentReferences: mergedRuleDocumentReferences,
    rankedRegistrations: mergedItems,
  };

  return validateAi002Result(
    finalResult,
    input.registrations.map((reg) => ({
      registrationId: reg.registrationId,
      memberUserIds: reg.members.map((m) => m.userId),
    })),
    input.category.eligibilityRules.map((rule) => rule.id),
  );
}
