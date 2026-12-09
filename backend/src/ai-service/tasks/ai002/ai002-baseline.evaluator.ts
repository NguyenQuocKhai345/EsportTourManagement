import {
  Ai002CategoryRegistrationReviewInput,
  Ai002CategoryRegistrationReviewResult,
  Ai002CheckStatus,
  Ai002EligibilityRuleCheckItem,
  Ai002MemberAssessment,
  Ai002MemberInput,
  Ai002PendingRegistrationInput,
  Ai002RankedRegistrationItem,
  Ai002Recommendation,
  Ai002RuleDocumentInput,
  Ai002RuleDocumentReference,
} from '../../../ai-contracts/ai002-registration-review.contract';
import {
  evaluateRatingSources,
  toSharedConfidenceLevel,
} from '../../shared/rating-evidence.evaluator';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return round2(values.reduce((acc, val) => acc + val, 0) / values.length);
}

function hasNonEmptyApplication(
  application: Record<string, unknown> | null,
): boolean {
  if (!application) return false;
  return Object.values(application).some((value) => {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value).length > 0;
    return true;
  });
}

function summarizeApplicationSnippet(
  application: Record<string, unknown> | null,
): string | null {
  if (!application || Object.keys(application).length === 0) {
    return null;
  }
  const serialized = JSON.stringify(application);
  if (serialized.length <= 220) {
    return serialized;
  }
  return `${serialized.slice(0, 217)}...`;
}

function buildRuleDocumentReferences(
  ruleDocuments: Ai002RuleDocumentInput[],
): Ai002RuleDocumentReference[] {
  const references: Ai002RuleDocumentReference[] = [];
  const relevantKeywords =
    /đăng ký|hồ sơ|thành viên|đội hình|roster|rank|sinh viên|điều kiện|thẻ|xác minh|quy định|tài khoản|cấm|gian lận|smurf|check-in/i;

  for (const doc of ruleDocuments) {
    if (!doc.chunks || doc.chunks.length === 0) {
      references.push({
        documentId: doc.id,
        scope: doc.scope,
        title: doc.title,
        chunkId: null,
        pageNumber: null,
        status: 'NEEDS_MANUAL_CHECK',
        note: doc.isProcessed
          ? 'Tài liệu thể lệ chưa có đoạn trích (RuleChunk); BTC vui lòng đối chiếu tài liệu gốc.'
          : 'Tài liệu thể lệ chưa được xử lý tách đoạn (isProcessed = false); BTC cần đối chiếu văn bản gốc.',
      });
      continue;
    }

    const matchingChunks = doc.chunks.filter((chunk) =>
      relevantKeywords.test(chunk.content),
    );
    const selectedChunks = (
      matchingChunks.length > 0 ? matchingChunks : doc.chunks
    ).slice(0, 2);

    for (const chunk of selectedChunks) {
      const snippet =
        chunk.content.length > 220
          ? `${chunk.content.slice(0, 217)}...`
          : chunk.content;
      references.push({
        documentId: doc.id,
        scope: doc.scope,
        title: doc.title,
        chunkId: chunk.id,
        pageNumber: chunk.pageNumber,
        status: 'NEEDS_MANUAL_CHECK',
        note: `Trích thể lệ cần đối chiếu: "${snippet}"`,
      });
    }
  }

  return references;
}

function checkMemberDefensiveValidity(
  member: Ai002MemberInput,
  input: Ai002CategoryRegistrationReviewInput,
): string[] {
  const issues: string[] = [];
  if (member.accountStatus !== 'ACTIVE' || member.accountRole !== 'PLAYER') {
    issues.push(
      `Tài khoản hiện ở trạng thái ${member.accountStatus}/${member.accountRole} (không còn là PLAYER đang hoạt động).`,
    );
  }
  if (
    !member.hasActiveProfile ||
    !member.profile ||
    member.profile.gameRating === null
  ) {
    issues.push(
      `Thiếu Player Game Profile đang hoạt động cho game ${input.game.name}.`,
    );
  }
  const { rankMin, rankMax } = input.category;
  if (rankMin || rankMax) {
    const rank = member.profile?.currentRank ?? null;
    if (!rank) {
      issues.push('Thiếu bậc rank hiện tại trong khi hạng mục có giới hạn rank.');
    } else if (rankMin && rank.sortOrder < rankMin.sortOrder) {
      issues.push(
        `Rank hiện tại (${rank.name}) thấp hơn mức tối thiểu (${rankMin.name}).`,
      );
    } else if (rankMax && rank.sortOrder > rankMax.sortOrder) {
      issues.push(
        `Rank hiện tại (${rank.name}) vượt quá mức tối đa (${rankMax.name}).`,
      );
    }
  }
  return issues;
}

/**
 * Heuristic baseline check for text-based eligibility rules against Registration.application.
 * Phase 2 Hybrid LLM will perform deeper semantic evaluation over rules & RuleDocument chunks.
 */
function evaluateEligibilityRulesForTeam(
  reg: Ai002PendingRegistrationInput,
  input: Ai002CategoryRegistrationReviewInput,
): {
  checks: Ai002EligibilityRuleCheckItem[];
  score: number;
  hasRequiredApplicationGap: boolean;
  strengths: string[];
  risks: string[];
  actions: string[];
} {
  const rules = input.category.eligibilityRules;
  const app = reg.application;
  const appHasData = hasNonEmptyApplication(app);
  const appSnippet = summarizeApplicationSnippet(app);
  const serializedApp = app ? JSON.stringify(app).toLowerCase() : '';
  const hasUnprocessedDoc = input.ruleDocuments.some(
    (doc) => !doc.chunks || doc.chunks.length === 0,
  );

  const strengths: string[] = [];
  const risks: string[] = [];
  const actions: string[] = [];

  if (rules.length === 0) {
    let score = appHasData ? 95 : 88;
    if (hasUnprocessedDoc) score -= 5;
    if (appHasData) {
      strengths.push('Hồ sơ có kèm thông tin bổ sung rõ ràng.');
    }
    return {
      checks: [],
      score: round2(clamp(score, 0, 100)),
      hasRequiredApplicationGap: false,
      strengths,
      risks,
      actions,
    };
  }

  let hasRequiredApplicationGap = false;
  let totalRulePoints = 0;

  const checks: Ai002EligibilityRuleCheckItem[] = rules.map((rule) => {
    const ruleText = `${rule.name} ${rule.description}`.toLowerCase();

    if (!appHasData) {
      if (rule.isRequired) {
        hasRequiredApplicationGap = true;
        risks.push(
          `Hồ sơ chưa cung cấp thông tin bổ sung cho điều kiện bắt buộc "${rule.name}".`,
        );
        actions.push(
          `Yêu cầu đội bổ sung thông tin cho điều kiện bắt buộc "${rule.name}".`,
        );
      }
      totalRulePoints += rule.isRequired ? 25 : 65;
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        isRequired: rule.isRequired,
        status: rule.isRequired ? 'WARNING' : 'NEEDS_MANUAL_CHECK',
        detail: rule.isRequired
          ? 'Hồ sơ chưa gửi kèm dữ liệu application để đối chiếu điều kiện bắt buộc.'
          : 'Hồ sơ chưa có thông tin bổ sung liên quan đến tiêu chí khuyến nghị.',
        evidenceFromApplication: null,
      };
    }

    // Heuristic 1: Student ID / MSSV list check
    if (/mssv|mã số sinh viên|studentid|sinh viên/.test(ruleText)) {
      const studentIdArray = Object.entries(app!).find(
        ([key, val]) => /studentid|mssv/i.test(key) && Array.isArray(val),
      )?.[1] as unknown[] | undefined;

      if (studentIdArray) {
        if (studentIdArray.length >= reg.activeMemberCount) {
          totalRulePoints += 92;
          strengths.push(
            `Hồ sơ đã cung cấp ${studentIdArray.length}/${reg.activeMemberCount} MSSV theo yêu cầu "${rule.name}".`,
          );
          actions.push(
            `Đối chiếu nhanh thẻ sinh viên cho điều kiện "${rule.name}" nếu cần xác minh trực tiếp.`,
          );
          return {
            ruleId: rule.id,
            ruleName: rule.name,
            isRequired: rule.isRequired,
            status: 'PASS',
            detail: `Hồ sơ cung cấp đủ ${studentIdArray.length}/${reg.activeMemberCount} MSSV trong application.`,
            evidenceFromApplication: JSON.stringify(studentIdArray),
          };
        }
        hasRequiredApplicationGap = hasRequiredApplicationGap || rule.isRequired;
        totalRulePoints += 40;
        risks.push(
          `Danh sách MSSV trong hồ sơ bị thiếu (${studentIdArray.length}/${reg.activeMemberCount} thành viên).`,
        );
        actions.push(
          `Yêu cầu đội trưởng bổ sung ${reg.activeMemberCount - studentIdArray.length} MSSV còn thiếu cho "${rule.name}".`,
        );
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          isRequired: rule.isRequired,
          status: 'WARNING',
          detail: `Hồ sơ mới liệt kê ${studentIdArray.length}/${reg.activeMemberCount} MSSV.`,
          evidenceFromApplication: JSON.stringify(studentIdArray),
        };
      }
    }

    // Heuristic 2: Discord / contact channel check
    if (/discord|liên hệ|contact/.test(ruleText)) {
      const discordEntry = Object.entries(app!).find(
        ([key, val]) =>
          /discord/i.test(key) &&
          typeof val === 'string' &&
          val.trim().length > 0,
      );
      if (discordEntry) {
        totalRulePoints += 95;
        strengths.push(
          `Đội trưởng đã cung cấp kênh Discord liên hệ theo yêu cầu "${rule.name}".`,
        );
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          isRequired: rule.isRequired,
          status: 'PASS',
          detail: `Hồ sơ đã cung cấp thông tin Discord (${String(discordEntry[1])}).`,
          evidenceFromApplication: `${discordEntry[0]}: ${String(discordEntry[1])}`,
        };
      }
      if (/chưa.*discord|không có discord|no discord/.test(serializedApp)) {
        hasRequiredApplicationGap = hasRequiredApplicationGap || rule.isRequired;
        totalRulePoints += 35;
        risks.push(
          `Hồ sơ thiếu kênh liên hệ Discord bắt buộc theo điều kiện "${rule.name}".`,
        );
        actions.push(
          `Yêu cầu đội trưởng cung cấp tài khoản Discord để nhận lịch check-in.`,
        );
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          isRequired: rule.isRequired,
          status: 'WARNING',
          detail: 'Hồ sơ chưa có tài khoản Discord hợp lệ theo yêu cầu.',
          evidenceFromApplication: appSnippet,
        };
      }
    }

    // Heuristic 3: Schedule / weekend commitment check
    if (/lịch|cuối tuần|check-in|khung giờ|cam kết/.test(ruleText)) {
      const hasCommitment =
        /weekend|available|check-in|thứ 7|chủ nhật|cam kết|sẵn sàng/.test(
          serializedApp,
        );
      if (hasCommitment) {
        totalRulePoints += 90;
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          isRequired: rule.isRequired,
          status: 'PASS',
          detail: 'Hồ sơ có xác nhận cam kết lịch thi đấu / check-in.',
          evidenceFromApplication: appSnippet,
        };
      }
    }

    totalRulePoints += 70;
    actions.push(
      `Xem nhanh điều kiện "${rule.name}" trong hồ sơ application khi chốt duyệt.`,
    );
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      isRequired: rule.isRequired,
      status: 'NEEDS_MANUAL_CHECK',
      detail:
        'Điều kiện văn bản tự do cần BTC (hoặc Hybrid LLM ở Phase 2) đối chiếu trực tiếp với nội dung application.',
      evidenceFromApplication: appSnippet,
    };
  });

  let score = totalRulePoints / rules.length;
  if (hasUnprocessedDoc) {
    score -= 5;
  }

  return {
    checks,
    score: round2(clamp(score, 0, 100)),
    hasRequiredApplicationGap,
    strengths,
    risks,
    actions,
  };
}

interface TeamScoringDraft {
  reg: Ai002PendingRegistrationInput;
  tier: number; // 0 = clean/preferred, 1 = eligible with soft warnings/risks, 2 = defensive violation
  hasDefensiveViolation: boolean;
  hasSeriousSoftRisk: boolean;
  fitScore: number;
  confidence: number;
  strengths: string[];
  risks: string[];
  actions: string[];
  componentBreakdown: {
    eligibilityAndRuleFit: number;
    ratingReliabilityFit: number;
    categorySkillBalanceFit: number;
    operationalReadinessFit: number;
  };
  eligibilityRuleChecks: Ai002EligibilityRuleCheckItem[];
  memberAssessments: Ai002MemberAssessment[];
}

function resolveCategoryTargetSkill(
  input: Ai002CategoryRegistrationReviewInput,
): number | null {
  const bench = input.acceptedRosterBenchmark;
  if (bench.averageSystemRating !== null) return bench.averageSystemRating;
  if (bench.averageGameRating !== null) return bench.averageGameRating;
  if (bench.averageRankScore !== null) return bench.averageRankScore;

  const { rankMin, rankMax } = input.category;
  if (rankMin && rankMax) {
    return round2((rankMin.rankScore + rankMax.rankScore) / 2);
  }
  if (rankMin) return rankMin.rankScore;
  if (rankMax) return rankMax.rankScore;
  return null;
}

function evaluateSingleRegistrationDraft(
  reg: Ai002PendingRegistrationInput,
  input: Ai002CategoryRegistrationReviewInput,
  targetSkill: number | null,
): TeamScoringDraft {
  const strengths: string[] = [];
  const risks: string[] = [];
  const actions: string[] = [];

  let hasDefensiveViolation = false;
  let seriousRatingRiskCount = 0;
  let staleMemberCount = 0;
  let strongSystemEvidenceCount = 0;
  let multiCategoryMemberCount = 0;

  if (
    reg.activeMemberCount < input.category.minPlayers ||
    reg.activeMemberCount > input.category.maxPlayers
  ) {
    hasDefensiveViolation = true;
    risks.push(
      `Cỡ đội hình (${reg.activeMemberCount}) không còn nằm trong [${input.category.minPlayers}..${input.category.maxPlayers}].`,
    );
  }

  const effectiveSkills: number[] = [];
  const memberConfidences: number[] = [];

  const memberAssessments: Ai002MemberAssessment[] = reg.members.map(
    (member) => {
      const ratingEval = evaluateRatingSources({
        hasActiveProfile: member.hasActiveProfile,
        profile: member.profile,
        systemRatingEvidence: member.systemRatingEvidence,
        evaluatedAtIso: input.evaluatedAt,
        reviewerLabel: 'BTC',
      });

      const defensiveIssues = checkMemberDefensiveValidity(member, input);
      if (defensiveIssues.length > 0) {
        hasDefensiveViolation = true;
      }

      const memberWarnings = [...defensiveIssues, ...ratingEval.risks];

      if (ratingEval.effectiveSkillSignal !== null) {
        effectiveSkills.push(ratingEval.effectiveSkillSignal);
      }
      memberConfidences.push(ratingEval.confidence);

      if (
        ratingEval.ratingAssessment.systemRatingEvidenceLevel === 'STRONG' ||
        ratingEval.ratingAssessment.systemRatingEvidenceLevel === 'MODERATE'
      ) {
        strongSystemEvidenceCount += 1;
      }

      if (ratingEval.ratingAssessment.gameRatingFreshness === 'STALE') {
        staleMemberCount += 1;
        risks.push(
          `Thành viên #${member.userId} có Game Rating đã ${ratingEval.ratingAssessment.gameRatingAgeDays} ngày chưa cập nhật (làm giảm độ tin cậy dữ liệu, không tự kết luận trình độ giảm).`,
        );
      }

      const gap = ratingEval.ratingAssessment.ratingGap;
      if (
        gap !== null &&
        gap > 20 &&
        ratingEval.ratingAssessment.systemRatingEvidenceLevel !== 'NONE'
      ) {
        seriousRatingRiskCount += 1;
        risks.push(
          `Thành viên #${member.userId} chênh lệch lớn (${gap} điểm) giữa Game Rating (${ratingEval.ratingAssessment.gameRating}) và System Rating (${ratingEval.ratingAssessment.systemRating}) — cần lưu ý nguy cơ khai lệch rank.`,
        );
        actions.push(
          `Xác minh lại rank và thành tích thực tế của thành viên #${member.userId} (lệch ${gap} điểm giữa 2 nguồn rating).`,
        );
      }

      if (member.otherActiveCategoriesInSameTournament.length > 0) {
        multiCategoryMemberCount += 1;
        const catNames = member.otherActiveCategoriesInSameTournament
          .map((cat) => cat.categoryName)
          .join(', ');
        memberWarnings.push(
          `Đang tham gia thêm hạng mục khác trong cùng giải: ${catNames}.`,
        );
        risks.push(
          `Thành viên #${member.userId} đăng ký song song ở hạng mục khác (${catNames}) — có rủi ro trùng lịch thi đấu.`,
        );
      }

      const eligibilityStatus: Ai002CheckStatus =
        defensiveIssues.length > 0
          ? 'FAIL'
          : memberWarnings.length > 0
            ? 'WARNING'
            : 'PASS';

      return {
        userId: member.userId,
        role: member.role,
        eligibilityStatus,
        confidence: ratingEval.confidence,
        confidenceLevel: ratingEval.confidenceLevel,
        preferredRatingSource: ratingEval.preferredRatingSource,
        currentRankName: member.profile?.currentRank?.name ?? null,
        ratingAssessment: ratingEval.ratingAssessment,
        warnings: memberWarnings,
      };
    },
  );

  // 1. Eligibility & Rule fit (30%)
  const ruleEval = evaluateEligibilityRulesForTeam(reg, input);
  const eligibilityAndRuleFit = ruleEval.score;
  strengths.push(...ruleEval.strengths);
  risks.push(...ruleEval.risks);
  actions.push(...ruleEval.actions);

  // 2. Rating reliability & anomaly fit (30%)
  const avgConfidence = average(memberConfidences) ?? 0.5;
  let ratingReliabilityFit = avgConfidence * 100;
  if (strongSystemEvidenceCount === reg.members.length) {
    ratingReliabilityFit += 8;
    strengths.push(
      `Toàn bộ ${reg.members.length} thành viên đều có bằng chứng thi đấu xác thực trên hệ thống.`,
    );
  } else if (strongSystemEvidenceCount > 0) {
    strengths.push(
      `${strongSystemEvidenceCount}/${reg.members.length} thành viên có bằng chứng thi đấu xác thực (System Rating).`,
    );
  }
  ratingReliabilityFit -= seriousRatingRiskCount * 18;
  ratingReliabilityFit -= staleMemberCount * 10;
  ratingReliabilityFit = round2(clamp(ratingReliabilityFit, 10, 100));

  // 3. Category skill balance fit (25%)
  const teamMeanSkill = average(effectiveSkills);
  let categorySkillBalanceFit = 75;
  if (teamMeanSkill !== null) {
    const spread =
      effectiveSkills.length >= 2
        ? Math.max(...effectiveSkills) - Math.min(...effectiveSkills)
        : 0;
    const spreadPenalty = spread > 25 ? Math.min(20, (spread - 25) * 0.6) : 0;

    if (targetSkill !== null) {
      const distance = Math.abs(teamMeanSkill - targetSkill);
      categorySkillBalanceFit = 100 - distance * 1.15 - spreadPenalty;
      if (distance <= 12 && spread <= 20) {
        strengths.push(
          `Mặt bằng thực lực đội (${teamMeanSkill}) tương thích tốt và đồng đều với mặt bằng hạng mục.`,
        );
      }
    } else {
      categorySkillBalanceFit = 60 + teamMeanSkill * 0.35 - spreadPenalty;
      if (spread <= 15 && effectiveSkills.length >= 2) {
        strengths.push('Trình độ các thành viên trong đội khá đồng đều.');
      }
    }
  }
  categorySkillBalanceFit = round2(clamp(categorySkillBalanceFit, 20, 100));

  // 4. Operational readiness fit (15%)
  let operationalReadinessFit = 100;
  if (multiCategoryMemberCount > 0) {
    operationalReadinessFit -= Math.min(60, multiCategoryMemberCount * 25);
    actions.push(
      `Lưu ý khả năng xung đột lịch thi đấu cho ${multiCategoryMemberCount} thành viên tham gia nhiều hạng mục cùng giải.`,
    );
  } else {
    strengths.push(
      'Không phát hiện thành viên nào đăng ký song song ở hạng mục khác (ít rủi ro xung đột lịch).',
    );
  }
  operationalReadinessFit = round2(clamp(operationalReadinessFit, 25, 100));

  let fitScore = round2(
    clamp(
      0.3 * eligibilityAndRuleFit +
        0.3 * ratingReliabilityFit +
        0.25 * categorySkillBalanceFit +
        0.15 * operationalReadinessFit,
      0,
      100,
    ),
  );
  if (hasDefensiveViolation) {
    fitScore = Math.min(fitScore, 29.99);
  }

  const hasSeriousSoftRisk =
    seriousRatingRiskCount > 0 ||
    staleMemberCount > 0 ||
    ruleEval.hasRequiredApplicationGap;

  const tier = hasDefensiveViolation ? 2 : hasSeriousSoftRisk ? 1 : 0;
  const teamConfidence = round2(
    clamp(
      avgConfidence - (ruleEval.hasRequiredApplicationGap ? 0.08 : 0),
      0.15,
      0.95,
    ),
  );

  return {
    reg,
    tier,
    hasDefensiveViolation,
    hasSeriousSoftRisk,
    fitScore,
    confidence: teamConfidence,
    strengths: Array.from(new Set(strengths)),
    risks: Array.from(new Set(risks)),
    actions: Array.from(new Set(actions)),
    componentBreakdown: {
      eligibilityAndRuleFit,
      ratingReliabilityFit,
      categorySkillBalanceFit,
      operationalReadinessFit,
    },
    eligibilityRuleChecks: ruleEval.checks,
    memberAssessments,
  };
}

export interface Ai002BaselineEvaluation {
  result: Ai002CategoryRegistrationReviewResult;
  defensiveViolationRegIds: Set<number>;
  seriousSoftRiskRegIds: Set<number>;
}

export function evaluateAi002CategoryBaseline(
  input: Ai002CategoryRegistrationReviewInput,
): Ai002BaselineEvaluation {
  const targetSkill = resolveCategoryTargetSkill(input);
  const ruleDocumentReferences = buildRuleDocumentReferences(
    input.ruleDocuments,
  );

  const drafts = input.registrations.map((reg) =>
    evaluateSingleRegistrationDraft(reg, input, targetSkill),
  );

  drafts.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    const timeA = Date.parse(a.reg.submittedAt);
    const timeB = Date.parse(b.reg.submittedAt);
    if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
      return timeA - timeB;
    }
    return a.reg.registrationId - b.reg.registrationId;
  });

  const remainingSlots = input.category.remainingSlots;
  const defensiveViolationRegIds = new Set<number>();
  const seriousSoftRiskRegIds = new Set<number>();

  let recommendedApproveCount = 0;
  let reviewCount = 0;
  let rejectCount = 0;

  const rankedRegistrations: Ai002RankedRegistrationItem[] = drafts.map(
    (draft, idx) => {
      const rank = idx + 1;
      if (draft.hasDefensiveViolation) {
        defensiveViolationRegIds.add(draft.reg.registrationId);
      }
      if (draft.hasSeriousSoftRisk) {
        seriousSoftRiskRegIds.add(draft.reg.registrationId);
      }

      const withinRemainingSlots =
        remainingSlots === null || rank <= remainingSlots;

      let recommendation: Ai002Recommendation;
      let reason: string;
      const actions = [...draft.actions];

      if (draft.hasDefensiveViolation) {
        recommendation = 'REJECT';
        reason = `Đội ${draft.reg.teamName} có sai lệch dữ liệu điều kiện sau khi nộp đơn (hồ sơ game/rank/tài khoản không còn hợp lệ); đề xuất từ chối để đội khắc phục.`;
        actions.unshift(
          'Từ chối hồ sơ kèm ghi chú rõ lỗi dữ liệu để đội trưởng cập nhật lại.',
        );
      } else if (remainingSlots !== null && remainingSlots <= 0) {
        recommendation = 'REJECT';
        reason = `Hạng mục đã hết suất trống (${input.category.acceptedTeamsCount}/${input.category.maxTeams} đội đã duyệt).`;
      } else if (!withinRemainingSlots) {
        recommendation = 'REVIEW';
        reason = `Đội ${draft.reg.teamName} đạt điểm phù hợp ${draft.fitScore}/100 (hạng #${rank}/${drafts.length}), nhưng vượt quá số suất trống hiện tại (còn ${remainingSlots} suất); nên xếp dự bị hoặc xem xét nếu từ chối đội xếp trên.`;
        actions.unshift(
          `Giữ hồ sơ ở trạng thái cân nhắc dự bị do hạng mục hiện chỉ còn ${remainingSlots} suất trống.`,
        );
      } else if (draft.hasSeriousSoftRisk || draft.fitScore < 65) {
        recommendation = 'REVIEW';
        reason = `Đội ${draft.reg.teamName} xếp hạng #${rank} (điểm phù hợp ${draft.fitScore}/100) nhưng có cảnh báo mềm về độ tin cậy rating hoặc thiếu thông tin bổ sung; BTC nên xác minh trước khi phê duyệt.`;
      } else {
        recommendation = 'APPROVE';
        reason = `Đội ${draft.reg.teamName} xếp hạng #${rank}/${drafts.length} với điểm phù hợp cao (${draft.fitScore}/100), hồ sơ đầy đủ và dữ liệu rating đáng tin cậy — đề xuất ưu tiên phê duyệt${remainingSlots !== null ? ` trong ${remainingSlots} suất trống hiện có` : ''}.`;
        if (actions.length === 0) {
          actions.push(
            'Đội phù hợp cao với hạng mục; BTC có thể phê duyệt trực tiếp nếu không có lưu ý bổ sung.',
          );
        }
      }

      if (recommendation === 'APPROVE') recommendedApproveCount += 1;
      else if (recommendation === 'REVIEW') reviewCount += 1;
      else rejectCount += 1;

      return {
        registrationId: draft.reg.registrationId,
        teamId: draft.reg.teamId,
        rank,
        fitScore: draft.fitScore,
        recommendation,
        confidence: draft.confidence,
        confidenceLevel: toSharedConfidenceLevel(draft.confidence),
        reason,
        strengths: draft.strengths,
        risks: draft.risks,
        suggestedActionsForBtc: Array.from(new Set(actions)),
        componentBreakdown: draft.componentBreakdown,
        eligibilityRuleChecks: draft.eligibilityRuleChecks,
        memberAssessments: draft.memberAssessments,
      };
    },
  );

  const slotsInfo =
    remainingSlots === null
      ? 'không giới hạn số đội'
      : `còn ${remainingSlots} suất trống (${input.category.acceptedTeamsCount}/${input.category.maxTeams} đã duyệt)`;
  const topNames = rankedRegistrations
    .filter((item) => item.recommendation === 'APPROVE')
    .slice(0, 3)
    .map((item) => {
      const reg = input.registrations.find(
        (r) => r.registrationId === item.registrationId,
      );
      return `#${item.rank} ${reg?.teamName ?? item.teamId} (${item.fitScore}đ)`;
    });

  const summaryParts: string[] = [
    `Đã đánh giá và xếp hạng ${rankedRegistrations.length} hồ sơ chờ duyệt cho hạng mục ${input.category.name} (${input.game.name}, ${slotsInfo})`,
  ];
  if (recommendedApproveCount > 0) {
    summaryParts.push(
      `đề xuất ưu tiên duyệt ${recommendedApproveCount} đội phù hợp nhất${topNames.length > 0 ? `: ${topNames.join(', ')}` : ''}`,
    );
  }
  if (reviewCount > 0) {
    summaryParts.push(
      `${reviewCount} đội cần BTC xem xét thêm (cảnh báo mềm hoặc vượt số suất trống)`,
    );
  }
  if (rejectCount > 0) {
    summaryParts.push(`${rejectCount} đội đề xuất từ chối`);
  }
  summaryParts.push(
    'Kết quả chỉ mang tính tham khảo; BTC tự quyết định cuối cùng',
  );

  return {
    result: {
      evaluatedAt: input.evaluatedAt,
      evaluationMode: 'RULE_BASED_BASELINE',
      summary: `${summaryParts.join('; ')}.`,
      remainingSlots,
      recommendedApproveCount,
      reviewCount,
      rejectCount,
      ruleDocumentReferences,
      rankedRegistrations,
    },
    defensiveViolationRegIds,
    seriousSoftRiskRegIds,
  };
}
