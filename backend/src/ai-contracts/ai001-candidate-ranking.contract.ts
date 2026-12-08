export const AI001_TASK_CODE = 'AI001' as const;
export const AI001_CONTRACT_VERSION = '1.0' as const;

export const AI001_CONFIDENCE_LEVELS = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type Ai001ConfidenceLevel = (typeof AI001_CONFIDENCE_LEVELS)[number];

export const AI001_PREFERRED_RATING_SOURCES = [
  'GAME_RATING',
  'SYSTEM_RATING',
  'BALANCED',
  'INSUFFICIENT_DATA',
] as const;
export type Ai001PreferredRatingSource =
  (typeof AI001_PREFERRED_RATING_SOURCES)[number];

export const AI001_ELIGIBILITY_STATUSES = [
  'ELIGIBLE',
  'WARNING',
  'INELIGIBLE',
] as const;
export type Ai001EligibilityStatus = (typeof AI001_ELIGIBILITY_STATUSES)[number];

export const AI001_FRESHNESS_LEVELS = [
  'FRESH',
  'MODERATE',
  'STALE',
  'UNKNOWN',
] as const;
export type Ai001FreshnessLevel = (typeof AI001_FRESHNESS_LEVELS)[number];

export const AI001_EVIDENCE_LEVELS = [
  'STRONG',
  'MODERATE',
  'LIMITED',
  'NONE',
] as const;
export type Ai001EvidenceLevel = (typeof AI001_EVIDENCE_LEVELS)[number];

export interface Ai001RankSummary {
  id: number;
  name: string;
  tier?: string;
  sortOrder: number;
  rankScore: number;
}

export interface Ai001EligibilityRuleInput {
  name: string;
  description: string;
  isRequired: boolean;
}

export interface Ai001TeamRosterSummary {
  profiledMemberCount: number;
  averageGameRating: number | null;
  averageSystemRating: number | null;
  averageRankScore: number | null;
}

export interface Ai001CandidateProfileInput {
  gameRating: number | null;
  gameRatingUpdatedAt: string | null;
  systemRating: number | null;
  systemRatingUpdatedAt: string | null;
  currentRank: Ai001RankSummary | null;
  rankPoints: number | null;
  rankSeason: string | null;
  rankUpdatedAt: string | null;
  yearsPlaying: number | null;
  matchesPlayed: number | null;
  winRate: number | null;
}

export interface Ai001SystemRatingEvidenceInput {
  verifiedMatchCount: number;
  adminAdjustmentCount: number;
  userProvidedCount: number;
  totalHistoryCount: number;
  latestVerifiedMatchAt: string | null;
}

export interface Ai001CandidateInput {
  joinRequestId: number;
  requestedAt: string;
  message: string | null;
  hasActiveProfile: boolean;
  profile: Ai001CandidateProfileInput | null;
  systemRatingEvidence: Ai001SystemRatingEvidenceInput;
}

export interface Ai001CandidateRankingInput {
  evaluatedAt: string;
  game: {
    id: number;
    name: string;
    slug: string;
    participationType: 'TEAM' | 'SOLO';
  };
  category: {
    id: number;
    name: string;
    minPlayers: number;
    maxPlayers: number;
    rankMin: Ai001RankSummary | null;
    rankMax: Ai001RankSummary | null;
    eligibilityNotes: string | null;
    eligibilityRules: Ai001EligibilityRuleInput[];
  };
  team: {
    id: number;
    name: string;
    currentMemberCount: number;
    openSlots: number;
    rosterSummary: Ai001TeamRosterSummary;
  };
  candidates: Ai001CandidateInput[];
}

export interface Ai001RatingAssessment {
  gameRating: number | null;
  gameRatingAgeDays: number | null;
  gameRatingFreshness: Ai001FreshnessLevel;
  systemRating: number | null;
  verifiedMatchCount: number;
  latestVerifiedMatchAgeDays: number | null;
  systemRatingEvidenceLevel: Ai001EvidenceLevel;
  ratingGap: number | null;
  explanation: string;
}

export interface Ai001ComponentBreakdown {
  effectiveSkillSignal: number | null;
  categoryEligibilityFit: number;
  teamCompatibilityFit: number;
  evidenceReliabilityFit: number;
}

export interface Ai001RankedCandidate {
  joinRequestId: number;
  rank: number;
  score: number;
  confidence: number;
  confidenceLevel: Ai001ConfidenceLevel;
  preferredRatingSource: Ai001PreferredRatingSource;
  eligibilityStatus: Ai001EligibilityStatus;
  profileActionNotice: string | null;
  reason: string;
  strengths: string[];
  risks: string[];
  ratingAssessment: Ai001RatingAssessment;
  componentBreakdown: Ai001ComponentBreakdown;
}

export interface Ai001CandidateRankingResult {
  evaluatedAt: string;
  evaluationMode: 'RULE_BASED_BASELINE' | 'HYBRID_LLM';
  summary: string;
  missingProfileCount: number;
  rankedCandidates: Ai001RankedCandidate[];
}

export function buildMissingGameProfileNotice(gameName: string): string {
  return `Ứng viên hiện chưa có profile đang hoạt động cho tựa game ${gameName}, cần nhắc người chơi cập nhật thông tin ở mục Hồ sơ Game để hệ thống và đội trưởng có đủ dữ liệu đánh giá.`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateAi001Input(input: unknown): Ai001CandidateRankingInput {
  if (!isObject(input)) {
    throw new Error('AI001 input must be an object.');
  }
  if (typeof input.evaluatedAt !== 'string' || Number.isNaN(Date.parse(input.evaluatedAt))) {
    throw new Error('AI001 input.evaluatedAt must be a valid ISO timestamp.');
  }
  if (!isObject(input.game) || typeof input.game.name !== 'string' || !input.game.name.trim()) {
    throw new Error('AI001 input.game is invalid.');
  }
  if (input.game.participationType !== 'TEAM') {
    throw new Error('AI001 only supports TEAM games.');
  }
  if (!isObject(input.category) || typeof input.category.maxPlayers !== 'number') {
    throw new Error('AI001 input.category is invalid.');
  }
  if (!isObject(input.team) || typeof input.team.id !== 'number') {
    throw new Error('AI001 input.team is invalid.');
  }
  if (!Array.isArray(input.candidates) || input.candidates.length === 0) {
    throw new Error('AI001 input.candidates must contain at least one pending candidate.');
  }

  const seenIds = new Set<number>();
  for (const candidate of input.candidates) {
    if (!isObject(candidate) || typeof candidate.joinRequestId !== 'number') {
      throw new Error('Each AI001 candidate must have a numeric joinRequestId.');
    }
    if (seenIds.has(candidate.joinRequestId)) {
      throw new Error(`Duplicate joinRequestId in AI001 input: ${candidate.joinRequestId}`);
    }
    seenIds.add(candidate.joinRequestId);
    if (typeof candidate.hasActiveProfile !== 'boolean') {
      throw new Error('Each AI001 candidate must specify hasActiveProfile.');
    }
    if (!isObject(candidate.systemRatingEvidence)) {
      throw new Error('Each AI001 candidate must include systemRatingEvidence.');
    }
  }

  return input as unknown as Ai001CandidateRankingInput;
}

export function validateAi001Result(
  result: unknown,
  expectedJoinRequestIds: number[],
): Ai001CandidateRankingResult {
  if (!isObject(result) || !Array.isArray(result.rankedCandidates)) {
    throw new Error('AI001 result must contain rankedCandidates.');
  }
  if (result.rankedCandidates.length !== expectedJoinRequestIds.length) {
    throw new Error(
      `AI001 returned ${result.rankedCandidates.length} candidates, expected ${expectedJoinRequestIds.length}.`,
    );
  }

  const expectedSet = new Set(expectedJoinRequestIds);
  const seenIds = new Set<number>();
  const seenRanks = new Set<number>();

  for (const item of result.rankedCandidates) {
    if (!isObject(item)) {
      throw new Error('AI001 ranked candidate must be an object.');
    }
    if (typeof item.joinRequestId !== 'number' || !expectedSet.has(item.joinRequestId)) {
      throw new Error(`Unexpected joinRequestId in AI001 result: ${String(item.joinRequestId)}`);
    }
    if (seenIds.has(item.joinRequestId)) {
      throw new Error(`Duplicate joinRequestId in AI001 result: ${item.joinRequestId}`);
    }
    seenIds.add(item.joinRequestId);

    if (
      typeof item.rank !== 'number' ||
      !Number.isInteger(item.rank) ||
      item.rank < 1 ||
      item.rank > expectedJoinRequestIds.length ||
      seenRanks.has(item.rank)
    ) {
      throw new Error(`Invalid or duplicate rank in AI001 result: ${String(item.rank)}`);
    }
    seenRanks.add(item.rank);

    if (typeof item.score !== 'number' || Number.isNaN(item.score) || item.score < 0 || item.score > 100) {
      throw new Error(`Invalid score for joinRequestId ${item.joinRequestId}.`);
    }
    if (
      typeof item.confidence !== 'number' ||
      Number.isNaN(item.confidence) ||
      item.confidence < 0 ||
      item.confidence > 1
    ) {
      throw new Error(`Invalid confidence for joinRequestId ${item.joinRequestId}.`);
    }
    if (
      typeof item.preferredRatingSource !== 'string' ||
      !(AI001_PREFERRED_RATING_SOURCES as readonly string[]).includes(item.preferredRatingSource)
    ) {
      throw new Error(`Invalid preferredRatingSource for joinRequestId ${item.joinRequestId}.`);
    }
    if (
      typeof item.eligibilityStatus !== 'string' ||
      !(AI001_ELIGIBILITY_STATUSES as readonly string[]).includes(item.eligibilityStatus)
    ) {
      throw new Error(`Invalid eligibilityStatus for joinRequestId ${item.joinRequestId}.`);
    }
    if (typeof item.reason !== 'string' || !item.reason.trim()) {
      throw new Error(`Missing reason for joinRequestId ${item.joinRequestId}.`);
    }
  }

  return result as unknown as Ai001CandidateRankingResult;
}
