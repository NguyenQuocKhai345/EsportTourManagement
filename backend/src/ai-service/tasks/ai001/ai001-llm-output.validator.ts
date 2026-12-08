import { BadGatewayException } from '@nestjs/common';
import {
  AI001_ELIGIBILITY_STATUSES,
  AI001_PREFERRED_RATING_SOURCES,
  Ai001CandidateRankingInput,
  Ai001CandidateRankingResult,
  Ai001ConfidenceLevel,
  Ai001EligibilityStatus,
  Ai001PreferredRatingSource,
  Ai001RankedCandidate,
  validateAi001Result,
} from '../../../ai-contracts/ai001-candidate-ranking.contract';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toConfidenceLevel(confidence: number): Ai001ConfidenceLevel {
  if (confidence >= 0.75) return 'HIGH';
  if (confidence >= 0.45) return 'MEDIUM';
  return 'LOW';
}

function normalizeStringArray(value: unknown, fieldName: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new BadGatewayException(
      `AI001 LLM output field "${fieldName}" must be an array of strings.`,
    );
  }
  const normalized: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      throw new BadGatewayException(
        `AI001 LLM output field "${fieldName}" must contain only strings.`,
      );
    }
    const trimmed = entry.trim();
    if (trimmed) normalized.push(trimmed);
  }
  return normalized.slice(0, 8);
}

export function validateAndMergeAi001LlmOutput(
  rawLlmOutput: unknown,
  input: Ai001CandidateRankingInput,
  baselineResult: Ai001CandidateRankingResult,
  hardIneligibleIds: Set<number>,
): Ai001CandidateRankingResult {
  if (!isObject(rawLlmOutput)) {
    throw new BadGatewayException('AI001 LLM output must be a JSON object.');
  }

  const summary =
    typeof rawLlmOutput.summary === 'string' && rawLlmOutput.summary.trim()
      ? rawLlmOutput.summary.trim()
      : null;
  if (!summary) {
    throw new BadGatewayException(
      'AI001 LLM output must include a non-empty summary.',
    );
  }

  if (!Array.isArray(rawLlmOutput.rankedCandidates)) {
    throw new BadGatewayException(
      'AI001 LLM output must include rankedCandidates array.',
    );
  }

  const expectedIds = input.candidates.map((c) => c.joinRequestId);
  if (rawLlmOutput.rankedCandidates.length !== expectedIds.length) {
    throw new BadGatewayException(
      `AI001 LLM returned ${rawLlmOutput.rankedCandidates.length} candidates, expected ${expectedIds.length}.`,
    );
  }

  const inputById = new Map(
    input.candidates.map((candidate) => [candidate.joinRequestId, candidate]),
  );
  const baselineById = new Map(
    baselineResult.rankedCandidates.map((item) => [item.joinRequestId, item]),
  );

  const seenIds = new Set<number>();
  const seenRanks = new Set<number>();
  const mergedItems: Ai001RankedCandidate[] = [];

  for (const rawItem of rawLlmOutput.rankedCandidates) {
    if (!isObject(rawItem)) {
      throw new BadGatewayException(
        'Each item in AI001 LLM rankedCandidates must be an object.',
      );
    }

    const joinRequestId = rawItem.joinRequestId;
    if (typeof joinRequestId !== 'number' || !inputById.has(joinRequestId)) {
      throw new BadGatewayException(
        `AI001 LLM returned an unknown joinRequestId: ${String(joinRequestId)}.`,
      );
    }
    if (seenIds.has(joinRequestId)) {
      throw new BadGatewayException(
        `AI001 LLM returned duplicate joinRequestId: ${joinRequestId}.`,
      );
    }
    seenIds.add(joinRequestId);

    const rank = rawItem.rank;
    if (
      typeof rank !== 'number' ||
      !Number.isInteger(rank) ||
      rank < 1 ||
      rank > expectedIds.length ||
      seenRanks.has(rank)
    ) {
      throw new BadGatewayException(
        `AI001 LLM returned invalid or duplicate rank: ${String(rank)}.`,
      );
    }
    seenRanks.add(rank);

    const score = rawItem.score;
    if (
      typeof score !== 'number' ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > 100
    ) {
      throw new BadGatewayException(
        `AI001 LLM returned invalid score for joinRequestId ${joinRequestId}.`,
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
        `AI001 LLM returned invalid confidence for joinRequestId ${joinRequestId}.`,
      );
    }

    const preferredRatingSource = rawItem.preferredRatingSource;
    if (
      typeof preferredRatingSource !== 'string' ||
      !(AI001_PREFERRED_RATING_SOURCES as readonly string[]).includes(
        preferredRatingSource,
      )
    ) {
      throw new BadGatewayException(
        `AI001 LLM returned invalid preferredRatingSource for joinRequestId ${joinRequestId}.`,
      );
    }

    const eligibilityStatus = rawItem.eligibilityStatus;
    if (
      typeof eligibilityStatus !== 'string' ||
      !(AI001_ELIGIBILITY_STATUSES as readonly string[]).includes(
        eligibilityStatus,
      )
    ) {
      throw new BadGatewayException(
        `AI001 LLM returned invalid eligibilityStatus for joinRequestId ${joinRequestId}.`,
      );
    }

    const reason =
      typeof rawItem.reason === 'string' && rawItem.reason.trim()
        ? rawItem.reason.trim()
        : null;
    if (!reason) {
      throw new BadGatewayException(
        `AI001 LLM returned empty reason for joinRequestId ${joinRequestId}.`,
      );
    }

    const candidateInput = inputById.get(joinRequestId)!;
    const baselineItem = baselineById.get(joinRequestId)!;

    // Anti-hallucination hard invariant 1: LLM cannot override hard ineligibility
    if (
      hardIneligibleIds.has(joinRequestId) &&
      eligibilityStatus !== 'INELIGIBLE'
    ) {
      throw new BadGatewayException(
        `AI001 LLM violated hard eligibility rule for joinRequestId ${joinRequestId}.`,
      );
    }

    // Anti-hallucination hard invariant 2: missing profile must stay INSUFFICIENT_DATA
    if (
      (!candidateInput.hasActiveProfile || !candidateInput.profile) &&
      preferredRatingSource !== 'INSUFFICIENT_DATA'
    ) {
      throw new BadGatewayException(
        `AI001 LLM returned ${preferredRatingSource} for missing-profile joinRequestId ${joinRequestId}.`,
      );
    }

    const ratingExplanation =
      typeof rawItem.ratingExplanation === 'string' &&
      rawItem.ratingExplanation.trim()
        ? rawItem.ratingExplanation.trim()
        : baselineItem.ratingAssessment.explanation;

    const strengths = normalizeStringArray(rawItem.strengths, 'strengths');
    const risks = normalizeStringArray(rawItem.risks, 'risks');

    const roundedConfidence = round2(confidence);
    mergedItems.push({
      joinRequestId,
      rank,
      score: round2(score),
      confidence: roundedConfidence,
      confidenceLevel: toConfidenceLevel(roundedConfidence),
      preferredRatingSource:
        preferredRatingSource as Ai001PreferredRatingSource,
      eligibilityStatus: eligibilityStatus as Ai001EligibilityStatus,
      // Always ground hard action notices & numeric measurements from verified code
      profileActionNotice: baselineItem.profileActionNotice,
      reason,
      strengths,
      risks,
      ratingAssessment: {
        ...baselineItem.ratingAssessment,
        explanation: ratingExplanation,
      },
      componentBreakdown: baselineItem.componentBreakdown,
    });
  }

  mergedItems.sort((a, b) => a.rank - b.rank);

  // Anti-hallucination hard invariant 3: INELIGIBLE must never outrank ELIGIBLE/WARNING
  let seenIneligible = false;
  for (const item of mergedItems) {
    if (item.eligibilityStatus === 'INELIGIBLE') {
      seenIneligible = true;
    } else if (seenIneligible) {
      throw new BadGatewayException(
        'AI001 LLM ranked an INELIGIBLE candidate ahead of an ELIGIBLE/WARNING candidate.',
      );
    }
  }

  const finalResult: Ai001CandidateRankingResult = {
    evaluatedAt: input.evaluatedAt,
    evaluationMode: 'HYBRID_LLM',
    summary,
    missingProfileCount: baselineResult.missingProfileCount,
    rankedCandidates: mergedItems,
  };

  return validateAi001Result(finalResult, expectedIds);
}
