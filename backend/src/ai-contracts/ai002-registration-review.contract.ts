import {
  Ai001ConfidenceLevel,
  Ai001EvidenceLevel,
  Ai001FreshnessLevel,
  Ai001PreferredRatingSource,
  Ai001RankSummary,
  Ai001RatingAssessment,
  Ai001SystemRatingEvidenceInput,
} from './ai001-candidate-ranking.contract';

export const AI002_TASK_CODE = 'AI002' as const;
export const AI002_CONTRACT_VERSION = '1.0' as const;

export const AI002_RECOMMENDATIONS = ['APPROVE', 'REVIEW', 'REJECT'] as const;
export type Ai002Recommendation = (typeof AI002_RECOMMENDATIONS)[number];

export const AI002_CHECK_STATUSES = ['PASS', 'WARNING', 'FAIL'] as const;
export type Ai002CheckStatus = (typeof AI002_CHECK_STATUSES)[number];

export const AI002_RULE_CHECK_STATUSES = [
  'PASS',
  'WARNING',
  'FAIL',
  'NEEDS_MANUAL_CHECK',
] as const;
export type Ai002RuleCheckStatus = (typeof AI002_RULE_CHECK_STATUSES)[number];

export const AI002_RULE_DOCUMENT_SCOPES = [
  'TOURNAMENT_GENERAL',
  'CATEGORY_SPECIFIC',
] as const;
export type Ai002RuleDocumentScope =
  (typeof AI002_RULE_DOCUMENT_SCOPES)[number];

export type Ai002ConfidenceLevel = Ai001ConfidenceLevel;
export type Ai002PreferredRatingSource = Ai001PreferredRatingSource;
export type Ai002FreshnessLevel = Ai001FreshnessLevel;
export type Ai002EvidenceLevel = Ai001EvidenceLevel;
export type Ai002RankSummary = Ai001RankSummary;
export type Ai002RatingAssessment = Ai001RatingAssessment;
export type Ai002SystemRatingEvidenceInput = Ai001SystemRatingEvidenceInput;

export interface Ai002EligibilityRuleInput {
  id: number;
  name: string;
  description: string;
  isRequired: boolean;
  sortOrder: number;
}

export interface Ai002RuleChunkInput {
  id: number;
  chunkIndex: number;
  pageNumber: number | null;
  content: string;
}

export interface Ai002RuleDocumentInput {
  id: number;
  scope: Ai002RuleDocumentScope;
  title: string;
  mimeType: string | null;
  isProcessed: boolean;
  chunks: Ai002RuleChunkInput[];
}

export interface Ai002MemberProfileInput {
  gameRating: number | null;
  gameRatingUpdatedAt: string | null;
  systemRating: number | null;
  systemRatingUpdatedAt: string | null;
  currentRank: Ai002RankSummary | null;
  rankPoints: number | null;
  rankSeason: string | null;
  rankUpdatedAt: string | null;
  yearsPlaying: number | null;
  matchesPlayed: number | null;
  winRate: number | null;
}

export interface Ai002MemberInput {
  userId: number;
  role: 'CAPTAIN' | 'MEMBER';
  accountStatus: string;
  accountRole: string;
  otherActiveCategoriesInSameTournament: Array<{
    categoryId: number;
    categoryName: string;
  }>;
  hasActiveProfile: boolean;
  profile: Ai002MemberProfileInput | null;
  systemRatingEvidence: Ai002SystemRatingEvidenceInput;
}

export interface Ai002PendingRegistrationInput {
  registrationId: number;
  teamId: number;
  teamName: string;
  teamTag: string | null;
  submittedAt: string;
  application: Record<string, unknown> | null;
  activeMemberCount: number;
  members: Ai002MemberInput[];
}

export interface Ai002AcceptedRosterBenchmark {
  acceptedTeamCount: number;
  profiledMemberCount: number;
  averageGameRating: number | null;
  averageSystemRating: number | null;
  averageRankScore: number | null;
}

export interface Ai002CategoryRegistrationReviewInput {
  evaluatedAt: string;
  tournament: {
    id: number;
    name: string;
    status: string;
    generalRules: string | null;
  };
  game: {
    id: number;
    name: string;
    slug: string;
    participationType: 'TEAM' | 'SOLO';
  };
  category: {
    id: number;
    name: string;
    participationType: 'TEAM' | 'SOLO';
    minPlayers: number;
    maxPlayers: number;
    maxTeams: number | null;
    acceptedTeamsCount: number;
    remainingSlots: number | null;
    rankMin: Ai002RankSummary | null;
    rankMax: Ai002RankSummary | null;
    eligibilityNotes: string | null;
    eligibilityRules: Ai002EligibilityRuleInput[];
  };
  acceptedRosterBenchmark: Ai002AcceptedRosterBenchmark;
  ruleDocuments: Ai002RuleDocumentInput[];
  registrations: Ai002PendingRegistrationInput[];
}

export interface Ai002EligibilityRuleCheckItem {
  ruleId: number;
  ruleName: string;
  isRequired: boolean;
  status: Ai002RuleCheckStatus;
  detail: string;
  evidenceFromApplication: string | null;
}

export interface Ai002RuleDocumentReference {
  documentId: number;
  scope: Ai002RuleDocumentScope;
  title: string;
  chunkId: number | null;
  pageNumber: number | null;
  status: Ai002RuleCheckStatus;
  note: string;
}

export interface Ai002MemberAssessment {
  userId: number;
  role: 'CAPTAIN' | 'MEMBER';
  eligibilityStatus: Ai002CheckStatus;
  confidence: number;
  confidenceLevel: Ai002ConfidenceLevel;
  preferredRatingSource: Ai002PreferredRatingSource;
  currentRankName: string | null;
  ratingAssessment: Ai002RatingAssessment;
  warnings: string[];
}

export interface Ai002ComponentBreakdown {
  eligibilityAndRuleFit: number;
  ratingReliabilityFit: number;
  categorySkillBalanceFit: number;
  operationalReadinessFit: number;
}

export interface Ai002RankedRegistrationItem {
  registrationId: number;
  teamId: number;
  rank: number;
  fitScore: number;
  recommendation: Ai002Recommendation;
  confidence: number;
  confidenceLevel: Ai002ConfidenceLevel;
  reason: string;
  strengths: string[];
  risks: string[];
  suggestedActionsForBtc: string[];
  componentBreakdown: Ai002ComponentBreakdown;
  eligibilityRuleChecks: Ai002EligibilityRuleCheckItem[];
  memberAssessments: Ai002MemberAssessment[];
}

export interface Ai002CategoryRegistrationReviewResult {
  evaluatedAt: string;
  evaluationMode: 'RULE_BASED_BASELINE' | 'HYBRID_LLM';
  summary: string;
  remainingSlots: number | null;
  recommendedApproveCount: number;
  reviewCount: number;
  rejectCount: number;
  ruleDocumentReferences: Ai002RuleDocumentReference[];
  rankedRegistrations: Ai002RankedRegistrationItem[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateAi002Input(
  input: unknown,
): Ai002CategoryRegistrationReviewInput {
  if (!isObject(input)) {
    throw new Error('AI002 input must be an object.');
  }
  if (
    typeof input.evaluatedAt !== 'string' ||
    Number.isNaN(Date.parse(input.evaluatedAt))
  ) {
    throw new Error('AI002 input.evaluatedAt must be a valid ISO timestamp.');
  }
  if (
    !isObject(input.tournament) ||
    typeof input.tournament.id !== 'number' ||
    typeof input.tournament.status !== 'string'
  ) {
    throw new Error('AI002 input.tournament is invalid.');
  }
  if (
    !isObject(input.game) ||
    typeof input.game.name !== 'string' ||
    !input.game.name.trim()
  ) {
    throw new Error('AI002 input.game is invalid.');
  }
  if (
    !isObject(input.category) ||
    typeof input.category.id !== 'number' ||
    typeof input.category.minPlayers !== 'number' ||
    typeof input.category.maxPlayers !== 'number' ||
    typeof input.category.acceptedTeamsCount !== 'number' ||
    !Array.isArray(input.category.eligibilityRules)
  ) {
    throw new Error('AI002 input.category is invalid.');
  }
  if (!Array.isArray(input.ruleDocuments)) {
    throw new Error('AI002 input.ruleDocuments must be an array.');
  }
  if (!Array.isArray(input.registrations) || input.registrations.length === 0) {
    throw new Error(
      'AI002 input.registrations must contain at least one pending registration.',
    );
  }

  const seenRegIds = new Set<number>();
  for (const reg of input.registrations) {
    if (
      !isObject(reg) ||
      typeof reg.registrationId !== 'number' ||
      typeof reg.teamId !== 'number' ||
      !Array.isArray(reg.members) ||
      reg.members.length === 0
    ) {
      throw new Error(
        'Each AI002 registration candidate must have registrationId, teamId and non-empty members.',
      );
    }
    if (seenRegIds.has(reg.registrationId)) {
      throw new Error(
        `Duplicate registrationId in AI002 input: ${reg.registrationId}`,
      );
    }
    seenRegIds.add(reg.registrationId);

    const seenMemberIds = new Set<number>();
    for (const member of reg.members) {
      if (!isObject(member) || typeof member.userId !== 'number') {
        throw new Error('Each AI002 member must have a numeric userId.');
      }
      if (seenMemberIds.has(member.userId)) {
        throw new Error(
          `Duplicate member userId ${member.userId} in registration ${reg.registrationId}.`,
        );
      }
      seenMemberIds.add(member.userId);
    }
  }

  return input as unknown as Ai002CategoryRegistrationReviewInput;
}

export function validateAi002Result(
  result: unknown,
  expectedRegistrations: Array<{
    registrationId: number;
    memberUserIds: number[];
  }>,
  expectedRuleIds: number[],
): Ai002CategoryRegistrationReviewResult {
  if (!isObject(result)) {
    throw new Error('AI002 result must be an object.');
  }
  if (
    result.evaluationMode !== 'RULE_BASED_BASELINE' &&
    result.evaluationMode !== 'HYBRID_LLM'
  ) {
    throw new Error('AI002 result.evaluationMode is invalid.');
  }
  if (typeof result.summary !== 'string' || !result.summary.trim()) {
    throw new Error('AI002 result.summary must be a non-empty string.');
  }
  if (!Array.isArray(result.ruleDocumentReferences)) {
    throw new Error('AI002 result.ruleDocumentReferences must be an array.');
  }
  if (!Array.isArray(result.rankedRegistrations)) {
    throw new Error('AI002 result.rankedRegistrations must be an array.');
  }
  if (result.rankedRegistrations.length !== expectedRegistrations.length) {
    throw new Error(
      `AI002 result count mismatch: expected ${expectedRegistrations.length}, got ${result.rankedRegistrations.length}.`,
    );
  }

  const expectedByRegId = new Map<number, Set<number>>(
    expectedRegistrations.map((item) => [
      item.registrationId,
      new Set(item.memberUserIds),
    ]),
  );
  const expectedRuleSet = new Set(expectedRuleIds);
  const seenRegIds = new Set<number>();
  const seenRanks = new Set<number>();

  for (const item of result.rankedRegistrations) {
    if (!isObject(item) || typeof item.registrationId !== 'number') {
      throw new Error('Each AI002 ranked item must have registrationId.');
    }
    const expectedMembers = expectedByRegId.get(item.registrationId);
    if (!expectedMembers) {
      throw new Error(
        `AI002 result returned unexpected registrationId: ${item.registrationId}`,
      );
    }
    if (seenRegIds.has(item.registrationId)) {
      throw new Error(
        `AI002 result returned duplicate registrationId: ${item.registrationId}`,
      );
    }
    seenRegIds.add(item.registrationId);

    if (
      typeof item.rank !== 'number' ||
      !Number.isInteger(item.rank) ||
      item.rank < 1 ||
      item.rank > expectedRegistrations.length ||
      seenRanks.has(item.rank)
    ) {
      throw new Error(
        `AI002 result returned invalid or duplicate rank: ${String(item.rank)}`,
      );
    }
    seenRanks.add(item.rank);

    if (
      typeof item.fitScore !== 'number' ||
      Number.isNaN(item.fitScore) ||
      item.fitScore < 0 ||
      item.fitScore > 100
    ) {
      throw new Error(
        `AI002 result fitScore must be between 0 and 100 for registration ${item.registrationId}.`,
      );
    }
    if (
      !AI002_RECOMMENDATIONS.includes(
        item.recommendation as Ai002Recommendation,
      )
    ) {
      throw new Error(
        `AI002 result recommendation is invalid for registration ${item.registrationId}.`,
      );
    }
    if (
      typeof item.confidence !== 'number' ||
      Number.isNaN(item.confidence) ||
      item.confidence < 0 ||
      item.confidence > 1
    ) {
      throw new Error(
        `AI002 result confidence must be between 0 and 1 for registration ${item.registrationId}.`,
      );
    }
    if (typeof item.reason !== 'string' || !item.reason.trim()) {
      throw new Error(
        `AI002 result reason must be a non-empty string for registration ${item.registrationId}.`,
      );
    }

    if (!Array.isArray(item.eligibilityRuleChecks)) {
      throw new Error(
        `AI002 result eligibilityRuleChecks must be an array for registration ${item.registrationId}.`,
      );
    }
    const seenRuleIds = new Set<number>();
    for (const ruleCheck of item.eligibilityRuleChecks) {
      if (
        !isObject(ruleCheck) ||
        typeof ruleCheck.ruleId !== 'number' ||
        !AI002_RULE_CHECK_STATUSES.includes(
          ruleCheck.status as Ai002RuleCheckStatus,
        )
      ) {
        throw new Error(
          `AI002 result contains invalid eligibilityRuleCheck for registration ${item.registrationId}.`,
        );
      }
      if (!expectedRuleSet.has(ruleCheck.ruleId) || seenRuleIds.has(ruleCheck.ruleId)) {
        throw new Error(
          `AI002 result ruleId mismatch (${ruleCheck.ruleId}) for registration ${item.registrationId}.`,
        );
      }
      seenRuleIds.add(ruleCheck.ruleId);
    }
    if (seenRuleIds.size !== expectedRuleSet.size) {
      throw new Error(
        `AI002 result rule check count mismatch for registration ${item.registrationId}.`,
      );
    }

    if (!Array.isArray(item.memberAssessments)) {
      throw new Error(
        `AI002 result memberAssessments must be an array for registration ${item.registrationId}.`,
      );
    }
    const seenMemberIds = new Set<number>();
    for (const member of item.memberAssessments) {
      if (
        !isObject(member) ||
        typeof member.userId !== 'number' ||
        !AI002_CHECK_STATUSES.includes(
          member.eligibilityStatus as Ai002CheckStatus,
        )
      ) {
        throw new Error(
          `AI002 result contains invalid memberAssessment for registration ${item.registrationId}.`,
        );
      }
      if (
        !expectedMembers.has(member.userId) ||
        seenMemberIds.has(member.userId)
      ) {
        throw new Error(
          `AI002 result member userId mismatch (${member.userId}) for registration ${item.registrationId}.`,
        );
      }
      seenMemberIds.add(member.userId);
    }
    if (seenMemberIds.size !== expectedMembers.size) {
      throw new Error(
        `AI002 result member assessment count mismatch for registration ${item.registrationId}.`,
      );
    }
  }

  return result as unknown as Ai002CategoryRegistrationReviewResult;
}
