import {
  Ai001CandidateInput,
  Ai001ConfidenceLevel,
  Ai001PreferredRatingSource,
  Ai001RatingAssessment,
} from '../../../ai-contracts/ai001-candidate-ranking.contract';
import { evaluateRatingSources } from '../../shared/rating-evidence.evaluator';

export interface RatingEvidenceEvaluation {
  preferredRatingSource: Ai001PreferredRatingSource;
  confidence: number;
  confidenceLevel: Ai001ConfidenceLevel;
  effectiveSkillSignal: number | null;
  ratingAssessment: Ai001RatingAssessment;
  strengths: string[];
  risks: string[];
}

export function evaluateCandidateRatingSources(
  candidate: Ai001CandidateInput,
  evaluatedAtIso: string,
): RatingEvidenceEvaluation {
  return evaluateRatingSources({
    hasActiveProfile: candidate.hasActiveProfile,
    profile: candidate.profile,
    systemRatingEvidence: candidate.systemRatingEvidence,
    evaluatedAtIso,
    reviewerLabel: 'captain',
  });
}
