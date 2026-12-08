import {
  Ai001CandidateRankingInput,
  Ai001CandidateRankingResult,
} from '../../../ai-contracts/ai001-candidate-ranking.contract';

export interface Ai001HybridPromptPair {
  systemPrompt: string;
  userPrompt: string;
}

const SYSTEM_PROMPT = [
  'Bạn là trợ lý phân tích tuyển chọn đội hình Esport cho hệ thống ETM (tác vụ AI001).',
  'Nhiệm vụ: đánh giá mức độ phù hợp của từng ứng viên đang xin gia nhập đội và xếp hạng từ 1 đến N để Captain tự ra quyết định.',
  '',
  'QUY TẮC BẮT BUỘC (KHÔNG ĐƯỢC VI PHẠM):',
  '1. Xem Game Rating (người chơi tự khai báo) và System Rating (hệ thống ghi nhận qua trận đấu) là HAI NGUỒN ĐỘC LẬP; không mặc định nguồn nào luôn chính xác hơn.',
  '2. Đánh giá độ mới của Game Rating (gameRatingAgeDays / gameRatingFreshness) và mức độ tích lũy bằng chứng của System Rating (verifiedMatchCount / systemRatingEvidenceLevel). Nếu verifiedMatchCount = 0 thì System Rating chưa có bằng chứng thi đấu độc lập.',
  '3. Dữ liệu cũ chỉ làm GIẢM độ tin cậy (confidence), TUYỆT ĐỐI KHÔNG tự suy diễn người chơi đã yếu đi hay trừ điểm thực lực chỉ vì lâu chưa cập nhật.',
  '4. Không chọn ứng viên tốt hơn chỉ vì có con số rating lớn hơn. Phải kết hợp: đáp ứng điều kiện hạng mục (rankMin/rankMax, eligibilityNotes, eligibilityRules), tương thích với roster hiện tại, độ tin cậy dữ liệu và nội dung lời nhắn xin gia nhập (message).',
  '5. Luật cứng về tính hợp lệ: mọi ứng viên có "hardIneligible": true (thiếu profile game hoặc rank ngoài khoảng rankMin/rankMax) BẮT BUỘC phải giữ "eligibilityStatus": "INELIGIBLE" và BẮT BUỘC xếp hạng sau tất cả ứng viên ELIGIBLE/WARNING.',
  '6. Ứng viên có "hasActiveProfile": false BẮT BUỘC giữ "preferredRatingSource": "INSUFFICIENT_DATA".',
  '7. Không bịa thêm ứng viên, không bỏ sót bất kỳ joinRequestId nào, không suy diễn thông tin cá nhân không có trong dữ liệu.',
  '8. Trong trường summary và reason, ưu tiên gọi theo thứ hạng (ví dụ: "ứng viên hạng 1", "ứng viên hạng 2") hoặc đặc điểm hồ sơ thay vì liệt kê mã số joinRequestId thô.',
  '9. Trả về DUY NHẤT một đối tượng JSON hợp lệ (không thêm giải thích ngoài JSON), nội dung giải thích viết bằng tiếng Việt rõ ràng, ngắn gọn, dễ hiểu cho Captain.',
  '',
  'CẤU TRÚC JSON ĐẦU RA BẮT BUỘC:',
  '{',
  '  "summary": "Tóm tắt tổng quan 1-3 câu bằng tiếng Việt cho Captain",',
  '  "rankedCandidates": [',
  '    {',
  '      "joinRequestId": 123,',
  '      "rank": 1,',
  '      "score": 82.5,',
  '      "confidence": 0.85,',
  '      "preferredRatingSource": "GAME_RATING | SYSTEM_RATING | BALANCED | INSUFFICIENT_DATA",',
  '      "eligibilityStatus": "ELIGIBLE | WARNING | INELIGIBLE",',
  '      "reason": "Giải thích tổng hợp ngắn gọn cho Captain",',
  '      "ratingExplanation": "Giải thích rõ đánh giá 2 nguồn Game Rating và System Rating, độ mới và bằng chứng",',
  '      "strengths": ["Điểm mạnh 1"],',
  '      "risks": ["Rủi ro hoặc điểm cần lưu ý 1"]',
  '    }',
  '  ]',
  '}',
].join('\n');

export function buildAi001HybridPrompts(
  input: Ai001CandidateRankingInput,
  baselineResult: Ai001CandidateRankingResult,
  hardIneligibleIds: Set<number>,
): Ai001HybridPromptPair {
  const baselineById = new Map(
    baselineResult.rankedCandidates.map((item) => [item.joinRequestId, item]),
  );

  const groundedPayload = {
    evaluatedAt: input.evaluatedAt,
    game: input.game,
    category: input.category,
    team: input.team,
    candidates: input.candidates.map((candidate) => {
      const base = baselineById.get(candidate.joinRequestId);
      return {
        joinRequestId: candidate.joinRequestId,
        requestedAt: candidate.requestedAt,
        message: candidate.message,
        hasActiveProfile: candidate.hasActiveProfile,
        hardIneligible: hardIneligibleIds.has(candidate.joinRequestId),
        profile: candidate.profile,
        systemRatingEvidence: candidate.systemRatingEvidence,
        verifiedBaselineSignals: base
          ? {
              baselineRank: base.rank,
              baselineScore: base.score,
              baselineConfidence: base.confidence,
              baselinePreferredRatingSource: base.preferredRatingSource,
              baselineEligibilityStatus: base.eligibilityStatus,
              ratingAssessmentFacts: {
                gameRatingAgeDays: base.ratingAssessment.gameRatingAgeDays,
                gameRatingFreshness: base.ratingAssessment.gameRatingFreshness,
                verifiedMatchCount: base.ratingAssessment.verifiedMatchCount,
                latestVerifiedMatchAgeDays:
                  base.ratingAssessment.latestVerifiedMatchAgeDays,
                systemRatingEvidenceLevel:
                  base.ratingAssessment.systemRatingEvidenceLevel,
                ratingGap: base.ratingAssessment.ratingGap,
              },
              componentBreakdown: base.componentBreakdown,
            }
          : null,
      };
    }),
  };

  const userPrompt = [
    'Hãy phân tích dữ liệu ứng viên dưới đây (đã được làm sạch PII và tính sẵn các bằng chứng định lượng) rồi trả về JSON đúng cấu trúc đã quy định:',
    JSON.stringify(groundedPayload),
  ].join('\n\n');

  return {
    systemPrompt: SYSTEM_PROMPT,
    userPrompt,
  };
}
