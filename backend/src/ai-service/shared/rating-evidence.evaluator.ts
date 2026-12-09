export type SharedConfidenceLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type SharedPreferredRatingSource =
  | 'GAME_RATING'
  | 'SYSTEM_RATING'
  | 'BALANCED'
  | 'INSUFFICIENT_DATA';
export type SharedFreshnessLevel = 'FRESH' | 'MODERATE' | 'STALE' | 'UNKNOWN';
export type SharedEvidenceLevel = 'STRONG' | 'MODERATE' | 'LIMITED' | 'NONE';

export interface SharedRatingProfileInput {
  gameRating: number | null;
  gameRatingUpdatedAt: string | null;
  systemRating: number | null;
  systemRatingUpdatedAt: string | null;
  rankUpdatedAt: string | null;
}

export interface SharedSystemRatingEvidenceInput {
  verifiedMatchCount: number;
  adminAdjustmentCount: number;
  userProvidedCount: number;
  totalHistoryCount: number;
  latestVerifiedMatchAt: string | null;
}

export interface SharedRatingAssessment {
  gameRating: number | null;
  gameRatingAgeDays: number | null;
  gameRatingFreshness: SharedFreshnessLevel;
  systemRating: number | null;
  verifiedMatchCount: number;
  latestVerifiedMatchAgeDays: number | null;
  systemRatingEvidenceLevel: SharedEvidenceLevel;
  ratingGap: number | null;
  explanation: string;
}

export interface SharedRatingEvidenceEvaluation {
  preferredRatingSource: SharedPreferredRatingSource;
  confidence: number;
  confidenceLevel: SharedConfidenceLevel;
  effectiveSkillSignal: number | null;
  ratingAssessment: SharedRatingAssessment;
  strengths: string[];
  risks: string[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function computeAgeDays(
  evaluatedAtMs: number,
  isoTimestamp: string | null,
): number | null {
  if (!isoTimestamp) return null;
  const parsed = Date.parse(isoTimestamp);
  if (Number.isNaN(parsed)) return null;
  const diffDays = (evaluatedAtMs - parsed) / MS_PER_DAY;
  return Math.max(0, Math.floor(diffDays));
}

function classifyGameRatingFreshness(ageDays: number | null): {
  level: SharedFreshnessLevel;
  weight: number;
} {
  if (ageDays === null) return { level: 'UNKNOWN', weight: 0.25 };
  if (ageDays <= 30) return { level: 'FRESH', weight: 1.0 };
  if (ageDays <= 90) return { level: 'MODERATE', weight: 0.7 };
  return { level: 'STALE', weight: 0.35 };
}

function classifySystemEvidence(
  verifiedMatchCount: number,
  adminAdjustmentCount: number,
  latestVerifiedMatchAgeDays: number | null,
): { level: SharedEvidenceLevel; weight: number } {
  if (verifiedMatchCount <= 0 && adminAdjustmentCount <= 0) {
    return { level: 'NONE', weight: 0 };
  }
  if (verifiedMatchCount >= 8) {
    const isRecent =
      latestVerifiedMatchAgeDays === null || latestVerifiedMatchAgeDays <= 120;
    return isRecent
      ? { level: 'STRONG', weight: 1.0 }
      : { level: 'MODERATE', weight: 0.7 };
  }
  if (verifiedMatchCount >= 3) {
    return { level: 'MODERATE', weight: 0.7 };
  }
  return { level: 'LIMITED', weight: 0.35 };
}

export function toSharedConfidenceLevel(
  confidence: number,
): SharedConfidenceLevel {
  if (confidence >= 0.75) return 'HIGH';
  if (confidence >= 0.45) return 'MEDIUM';
  return 'LOW';
}

export function evaluateRatingSources(params: {
  hasActiveProfile: boolean;
  profile: SharedRatingProfileInput | null;
  systemRatingEvidence: SharedSystemRatingEvidenceInput;
  evaluatedAtIso: string;
  reviewerLabel?: string;
}): SharedRatingEvidenceEvaluation {
  const evaluatedAtMs = Date.parse(params.evaluatedAtIso);
  const profile = params.profile;
  const evidence = params.systemRatingEvidence;
  const reviewerLabel = params.reviewerLabel ?? 'captain';

  if (!params.hasActiveProfile || !profile) {
    return {
      preferredRatingSource: 'INSUFFICIENT_DATA',
      confidence: 0.1,
      confidenceLevel: 'LOW',
      effectiveSkillSignal: null,
      ratingAssessment: {
        gameRating: null,
        gameRatingAgeDays: null,
        gameRatingFreshness: 'UNKNOWN',
        systemRating: null,
        verifiedMatchCount: evidence.verifiedMatchCount,
        latestVerifiedMatchAgeDays: computeAgeDays(
          evaluatedAtMs,
          evidence.latestVerifiedMatchAt,
        ),
        systemRatingEvidenceLevel: 'NONE',
        ratingGap: null,
        explanation:
          'Chưa có hồ sơ game đang hoạt động nên chưa thể đánh giá Game Rating hay System Rating.',
      },
      strengths: [],
      risks: ['Chưa tạo hồ sơ game cho tựa game này.'],
    };
  }

  const gameRating = profile.gameRating;
  const systemRating = profile.systemRating;
  const gameRatingAgeDays = computeAgeDays(
    evaluatedAtMs,
    profile.gameRatingUpdatedAt ?? profile.rankUpdatedAt,
  );
  const latestVerifiedMatchAgeDays = computeAgeDays(
    evaluatedAtMs,
    evidence.latestVerifiedMatchAt,
  );

  const freshness =
    gameRating === null
      ? { level: 'UNKNOWN' as SharedFreshnessLevel, weight: 0 }
      : classifyGameRatingFreshness(gameRatingAgeDays);
  const sysEvidence =
    systemRating === null
      ? { level: 'NONE' as SharedEvidenceLevel, weight: 0 }
      : classifySystemEvidence(
          evidence.verifiedMatchCount,
          evidence.adminAdjustmentCount,
          latestVerifiedMatchAgeDays,
        );

  const ratingGap =
    gameRating !== null && systemRating !== null
      ? round2(Math.abs(gameRating - systemRating))
      : null;

  if (gameRating === null && systemRating === null) {
    return {
      preferredRatingSource: 'INSUFFICIENT_DATA',
      confidence: 0.15,
      confidenceLevel: 'LOW',
      effectiveSkillSignal: null,
      ratingAssessment: {
        gameRating: null,
        gameRatingAgeDays,
        gameRatingFreshness: freshness.level,
        systemRating: null,
        verifiedMatchCount: evidence.verifiedMatchCount,
        latestVerifiedMatchAgeDays,
        systemRatingEvidenceLevel: sysEvidence.level,
        ratingGap: null,
        explanation:
          'Hồ sơ hiện chưa có dữ liệu Game Rating và System Rating để đánh giá trình độ.',
      },
      strengths: [],
      risks: ['Thiếu cả Game Rating lẫn System Rating.'],
    };
  }

  let preferredRatingSource: SharedPreferredRatingSource;
  if (
    gameRating !== null &&
    (systemRating === null || sysEvidence.level === 'NONE')
  ) {
    preferredRatingSource = 'GAME_RATING';
  } else if (systemRating !== null && gameRating === null) {
    preferredRatingSource =
      sysEvidence.level === 'NONE' ? 'INSUFFICIENT_DATA' : 'SYSTEM_RATING';
  } else if (sysEvidence.weight >= freshness.weight + 0.2) {
    preferredRatingSource = 'SYSTEM_RATING';
  } else if (freshness.weight >= sysEvidence.weight + 0.2) {
    preferredRatingSource = 'GAME_RATING';
  } else {
    preferredRatingSource = 'BALANCED';
  }

  // Compute effective skill signal strictly from available ratings without
  // penalizing skill points merely because data is stale.
  let effectiveSkillSignal: number;
  if (
    gameRating !== null &&
    (systemRating === null || sysEvidence.weight === 0)
  ) {
    effectiveSkillSignal = gameRating;
  } else if (systemRating !== null && gameRating === null) {
    effectiveSkillSignal = systemRating;
  } else {
    const totalWeight = freshness.weight + sysEvidence.weight;
    effectiveSkillSignal =
      totalWeight > 0
        ? (gameRating! * freshness.weight + systemRating! * sysEvidence.weight) /
          totalWeight
        : (gameRating! + systemRating!) / 2;
  }
  effectiveSkillSignal = round2(clamp(effectiveSkillSignal, 0, 100));

  let confidence = Math.max(freshness.weight, sysEvidence.weight) * 0.85;
  if (sysEvidence.weight > 0 && freshness.weight > 0 && ratingGap !== null) {
    if (ratingGap <= 10) {
      confidence += 0.1;
    } else if (
      ratingGap > 20 &&
      sysEvidence.weight >= 0.7 &&
      freshness.weight >= 0.7
    ) {
      confidence -= 0.12;
    }
  }
  confidence = round2(clamp(confidence, 0.15, 0.95));
  const confidenceLevel = toSharedConfidenceLevel(confidence);

  const strengths: string[] = [];
  const risks: string[] = [];
  const explanationParts: string[] = [];

  if (preferredRatingSource === 'SYSTEM_RATING') {
    explanationParts.push(
      `Ưu tiên System Rating (${systemRating}) vì có ${evidence.verifiedMatchCount} trận thi đấu xác thực trên hệ thống`,
    );
    strengths.push(
      `Có ${evidence.verifiedMatchCount} trận thi đấu được hệ thống xác thực cho System Rating.`,
    );
  } else if (preferredRatingSource === 'GAME_RATING') {
    if (sysEvidence.level === 'NONE') {
      explanationParts.push(
        `Ưu tiên Game Rating (${gameRating}) vì System Rating hiện chưa có trận xác thực trên hệ thống (mới khởi tạo từ hồ sơ tự khai báo)`,
      );
      risks.push(
        'Chưa có lịch sử thi đấu xác thực trên hệ thống cho System Rating.',
      );
    } else {
      explanationParts.push(
        `Ưu tiên Game Rating (${gameRating}) vì hồ sơ mới cập nhật hơn so với lượng bằng chứng System Rating hiện có (${evidence.verifiedMatchCount} trận xác thực)`,
      );
    }
  } else if (preferredRatingSource === 'BALANCED') {
    explanationParts.push(
      `Kết hợp cân bằng Game Rating (${gameRating}) và System Rating (${systemRating}, ${evidence.verifiedMatchCount} trận xác thực)`,
    );
    strengths.push(
      `Cả Game Rating và System Rating (${evidence.verifiedMatchCount} trận xác thực) đều có cơ sở tham chiếu.`,
    );
  }

  if (freshness.level === 'FRESH' && gameRatingAgeDays !== null) {
    strengths.push(
      `Hồ sơ Game Rating được cập nhật gần đây (${gameRatingAgeDays} ngày trước).`,
    );
  } else if (freshness.level === 'STALE' && gameRatingAgeDays !== null) {
    explanationParts.push(
      `Game Rating đã ${gameRatingAgeDays} ngày chưa cập nhật nên độ tin cậy giảm (dữ liệu cũ không chứng minh người chơi yếu đi, ${reviewerLabel} nên xác nhận thêm phong độ hiện tại)`,
    );
    risks.push(
      `Game Rating đã ${gameRatingAgeDays} ngày chưa cập nhật (làm giảm độ tin cậy dữ liệu, không tự kết luận trình độ giảm).`,
    );
  }

  if (ratingGap !== null && ratingGap > 20 && sysEvidence.level !== 'NONE') {
    explanationParts.push(
      `chênh lệch giữa Game Rating và System Rating khá lớn (${ratingGap} điểm), cần kiểm tra thêm`,
    );
    risks.push(
      `Chênh lệch đáng kể (${ratingGap} điểm) giữa Game Rating và System Rating.`,
    );
  }

  const explanation = `${explanationParts.join('; ')}.`;

  return {
    preferredRatingSource,
    confidence,
    confidenceLevel,
    effectiveSkillSignal,
    ratingAssessment: {
      gameRating,
      gameRatingAgeDays,
      gameRatingFreshness: freshness.level,
      systemRating,
      verifiedMatchCount: evidence.verifiedMatchCount,
      latestVerifiedMatchAgeDays,
      systemRatingEvidenceLevel: sysEvidence.level,
      ratingGap,
      explanation,
    },
    strengths,
    risks,
  };
}
