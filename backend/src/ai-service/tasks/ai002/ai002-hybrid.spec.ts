import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import {
  AI002_CONTRACT_VERSION,
  AI002_TASK_CODE,
  Ai002CategoryRegistrationReviewInput,
} from '../../../ai-contracts/ai002-registration-review.contract';
import { AiProvider } from '../../core/ai-provider.port';
import { Ai002RegistrationReviewHandler } from './ai002-registration-review.handler';

function createHybridInput(): Ai002CategoryRegistrationReviewInput {
  return {
    evaluatedAt: '2026-12-09T12:00:00.000Z',
    tournament: {
      id: 910001,
      name: 'ETM Student Championship 2026',
      status: 'REGISTRATION_OPEN',
      generalRules: 'Khai báo trung thực và cung cấp Discord liên hệ.',
    },
    game: {
      id: 1,
      name: 'League of Legends',
      slug: 'league-of-legends',
      participationType: 'TEAM',
    },
    category: {
      id: 910101,
      name: 'LoL Sinh viên',
      participationType: 'TEAM',
      minPlayers: 2,
      maxPlayers: 5,
      maxTeams: 3,
      acceptedTeamsCount: 2,
      remainingSlots: 1, // Chỉ còn 1 suất trống!
      rankMin: { id: 10, name: 'Gold IV', sortOrder: 10, rankScore: 40 },
      rankMax: { id: 25, name: 'Master', sortOrder: 25, rankScore: 88 },
      eligibilityNotes: 'Cung cấp MSSV và Discord.',
      eligibilityRules: [
        {
          id: 910201,
          name: 'Tư cách sinh viên và MSSV',
          description: 'Ghi đủ MSSV theo số thành viên.',
          isRequired: true,
          sortOrder: 1,
        },
        {
          id: 910202,
          name: 'Discord đội trưởng',
          description: 'Cung cấp tài khoản Discord.',
          isRequired: true,
          sortOrder: 2,
        },
      ],
    },
    acceptedRosterBenchmark: {
      acceptedTeamCount: 2,
      profiledMemberCount: 4,
      averageGameRating: 66,
      averageSystemRating: 68,
      averageRankScore: 68,
    },
    ruleDocuments: [
      {
        id: 910251,
        scope: 'TOURNAMENT_GENERAL',
        title: 'Điều lệ chung',
        mimeType: 'application/pdf',
        isProcessed: true,
        chunks: [
          {
            id: 910261,
            chunkIndex: 0,
            pageNumber: 1,
            content: 'Điều 3 - Ưu tiên đội hồ sơ đầy đủ và bằng chứng thi đấu xác thực.',
          },
        ],
      },
      {
        id: 910253,
        scope: 'CATEGORY_SPECIFIC',
        title: 'Phụ lục chưa tách chunk',
        mimeType: 'application/pdf',
        isProcessed: false,
        chunks: [],
      },
    ],
    registrations: [
      {
        registrationId: 910501,
        teamId: 910301,
        teamName: 'AI002 Clean Squad',
        teamTag: 'CLN',
        submittedAt: '2026-12-05T10:00:00.000Z',
        application: {
          studentIds: ['2310101', '2310102'],
          captainDiscord: 'capone_hcmut',
        },
        activeMemberCount: 2,
        members: [
          {
            userId: 900003,
            role: 'CAPTAIN',
            accountStatus: 'ACTIVE',
            accountRole: 'PLAYER',
            otherActiveCategoriesInSameTournament: [],
            hasActiveProfile: true,
            profile: {
              gameRating: 67,
              gameRatingUpdatedAt: '2026-12-03T00:00:00.000Z',
              systemRating: 70,
              systemRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
              currentRank: { id: 20, name: 'Diamond III', sortOrder: 20, rankScore: 74 },
              rankPoints: 50,
              rankSeason: '2026 S2',
              rankUpdatedAt: '2026-12-03T00:00:00.000Z',
              yearsPlaying: 4,
              matchesPlayed: 1100,
              winRate: 54.5,
            },
            systemRatingEvidence: {
              verifiedMatchCount: 8,
              adminAdjustmentCount: 0,
              userProvidedCount: 1,
              totalHistoryCount: 9,
              latestVerifiedMatchAt: '2026-12-05T00:00:00.000Z',
            },
          },
          {
            userId: 900004,
            role: 'MEMBER',
            accountStatus: 'ACTIVE',
            accountRole: 'PLAYER',
            otherActiveCategoriesInSameTournament: [],
            hasActiveProfile: true,
            profile: {
              gameRating: 64,
              gameRatingUpdatedAt: '2026-12-02T00:00:00.000Z',
              systemRating: 68,
              systemRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
              currentRank: { id: 18, name: 'Emerald III', sortOrder: 18, rankScore: 66 },
              rankPoints: 35,
              rankSeason: '2026 S2',
              rankUpdatedAt: '2026-12-02T00:00:00.000Z',
              yearsPlaying: 3.5,
              matchesPlayed: 950,
              winRate: 53,
            },
            systemRatingEvidence: {
              verifiedMatchCount: 10,
              adminAdjustmentCount: 0,
              userProvidedCount: 1,
              totalHistoryCount: 11,
              latestVerifiedMatchAt: '2026-12-05T00:00:00.000Z',
            },
          },
        ],
      },
      {
        registrationId: 910504,
        teamId: 910304,
        teamName: 'AI002 Risk Signal Squad',
        teamTag: 'RSK',
        submittedAt: '2026-12-07T10:00:00.000Z',
        application: {
          studentIds: ['2110303'],
          contactNote: 'Chưa có Discord.',
        },
        activeMemberCount: 2,
        members: [
          {
            userId: 900005,
            role: 'CAPTAIN',
            accountStatus: 'ACTIVE',
            accountRole: 'PLAYER',
            otherActiveCategoriesInSameTournament: [],
            hasActiveProfile: true,
            profile: {
              gameRating: 75,
              gameRatingUpdatedAt: '2026-06-01T00:00:00.000Z', // STALE
              systemRating: 68,
              systemRatingUpdatedAt: '2026-06-01T00:00:00.000Z',
              currentRank: { id: 22, name: 'Diamond I', sortOrder: 22, rankScore: 80 },
              rankPoints: 84,
              rankSeason: '2026 S1',
              rankUpdatedAt: '2026-06-01T00:00:00.000Z',
              yearsPlaying: 5,
              matchesPlayed: 1500,
              winRate: 58,
            },
            systemRatingEvidence: {
              verifiedMatchCount: 0,
              adminAdjustmentCount: 0,
              userProvidedCount: 1,
              totalHistoryCount: 1,
              latestVerifiedMatchAt: null,
            },
          },
          {
            userId: 900007,
            role: 'MEMBER',
            accountStatus: 'ACTIVE',
            accountRole: 'PLAYER',
            otherActiveCategoriesInSameTournament: [],
            hasActiveProfile: true,
            profile: {
              gameRating: 82,
              gameRatingUpdatedAt: '2026-12-04T00:00:00.000Z',
              systemRating: 55, // gap 27 > 20
              systemRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
              currentRank: { id: 25, name: 'Master', sortOrder: 25, rankScore: 88 },
              rankPoints: 120,
              rankSeason: '2026 S2',
              rankUpdatedAt: '2026-12-04T00:00:00.000Z',
              yearsPlaying: 4.5,
              matchesPlayed: 1600,
              winRate: 60,
            },
            systemRatingEvidence: {
              verifiedMatchCount: 8,
              adminAdjustmentCount: 0,
              userProvidedCount: 1,
              totalHistoryCount: 9,
              latestVerifiedMatchAt: '2026-12-05T00:00:00.000Z',
            },
          },
        ],
      },
    ],
  };
}

describe('Ai002RegistrationReviewHandler (Phase 2 Hybrid LLM + Anti-Hallucination Guard)', () => {
  it('runs HYBRID_LLM mode, propagates fallback/usage meta, clamps over-slot APPROVE to REVIEW, and never marks unprocessed doc PASS', async () => {
    const completeMock = jest.fn().mockResolvedValue({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      fallbackUsed: true,
      primaryProvider: 'gemini',
      usage: { inputTokens: 1800, outputTokens: 650 },
      result: {
        summary:
          'Trong 2 đội chờ duyệt cho 1 suất trống, AI002 Clean Squad là lựa chọn vượt trội nhất nhờ hồ sơ đầy đủ và bằng chứng thi đấu mạnh.',
        ruleDocumentNotes: [
          {
            documentId: 910251,
            chunkId: 910261,
            status: 'PASS',
            note: 'Điều 3 ưu tiên hồ sơ đầy đủ được AI002 Clean Squad đáp ứng tốt.',
          },
          {
            documentId: 910253,
            chunkId: null,
            status: 'PASS', // LLM tries to claim PASS on unprocessed doc -> must be clamped to NEEDS_MANUAL_CHECK
            note: 'Đã kiểm tra phụ lục.',
          },
        ],
        rankedRegistrations: [
          {
            registrationId: 910501,
            rank: 1,
            fitScore: 91.2,
            recommendation: 'APPROVE',
            confidence: 0.89,
            reason: 'Đội AI002 Clean Squad đầy đủ MSSV, Discord và bằng chứng System Rating mạnh.',
            strengths: ['Đủ 2/2 MSSV và Discord', 'Bằng chứng 8-10 trận xác thực'],
            risks: [],
            suggestedActionsForBtc: ['Có thể phê duyệt cho suất trống cuối cùng.'],
            eligibilityRuleChecks: [
              {
                ruleId: 910201,
                status: 'PASS',
                detail: 'Cung cấp đủ 2/2 MSSV.',
                evidenceFromApplication: '["2310101","2310102"]',
              },
              {
                ruleId: 910202,
                status: 'PASS',
                detail: 'Có tài khoản Discord capone_hcmut.',
                evidenceFromApplication: 'capone_hcmut',
              },
            ],
          },
          {
            registrationId: 910504,
            rank: 2,
            fitScore: 61.5,
            recommendation: 'APPROVE', // LLM mistakenly recommends APPROVE despite remainingSlots=1 AND seriousSoftRisk -> must be clamped to REVIEW!
            confidence: 0.48,
            reason: 'Đội AI002 Risk Signal Squad cần kiểm tra thêm thành viên #900007.',
            strengths: ['Rank trong khoảng quy định'],
            risks: ['Thành viên #900007 lệch 27 điểm', 'Thiếu MSSV và Discord'],
            suggestedActionsForBtc: ['Yêu cầu bổ sung MSSV và Discord.'],
            eligibilityRuleChecks: [
              {
                ruleId: 910201,
                status: 'WARNING',
                detail: 'Thiếu 1 MSSV.',
                evidenceFromApplication: '["2110303"]',
              },
              {
                ruleId: 910202,
                status: 'FAIL',
                detail: 'Chưa có Discord.',
                evidenceFromApplication: 'Chưa có Discord.',
              },
            ],
          },
        ],
      },
    });

    const mockProvider: AiProvider = {
      name: 'gemini',
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      complete: completeMock,
    };

    const handler = new Ai002RegistrationReviewHandler(mockProvider);
    let capturedMeta: any = null;
    const input = createHybridInput();

    const result = await handler.execute(input, {
      requestId: 'req-hybrid-1',
      taskCode: AI002_TASK_CODE,
      contractVersion: AI002_CONTRACT_VERSION,
      setExecutionMeta: (meta) => {
        capturedMeta = meta;
      },
    });

    // Verify prompt includes RuleDocuments, prompt-injection defense, and verified rank bounds flags
    const sentPrompt = completeMock.mock.calls[0][0];
    expect(sentPrompt.systemPrompt).toContain('CHỐNG PROMPT INJECTION');
    expect(sentPrompt.systemPrompt).toContain('rankWithinCategoryBounds');
    expect(sentPrompt.userPrompt).toContain('Điều 3 - Ưu tiên đội hồ sơ đầy đủ');
    expect(sentPrompt.userPrompt).toContain('"rankWithinCategoryBounds":true');

    expect(result.evaluationMode).toBe('HYBRID_LLM');
    expect(result.recommendedApproveCount).toBe(1);
    expect(result.reviewCount).toBe(1);
    expect(result.rejectCount).toBe(0);
    expect(result.rankedRegistrations[0].recommendation).toBe('APPROVE');
    // Clamped safely from APPROVE to REVIEW
    expect(result.rankedRegistrations[1].recommendation).toBe('REVIEW');
    // Unprocessed doc clamped back to NEEDS_MANUAL_CHECK
    expect(
      result.ruleDocumentReferences.find((r) => r.documentId === 910253)?.status,
    ).toBe('NEEDS_MANUAL_CHECK');
    // Rule metadata grounded strictly from DB
    expect(result.rankedRegistrations[0].eligibilityRuleChecks[0].ruleName).toBe(
      'Tư cách sinh viên và MSSV',
    );
    expect(result.rankedRegistrations[0].eligibilityRuleChecks[0].isRequired).toBe(
      true,
    );
    // Execution metadata propagated including fallback info
    expect(capturedMeta).toEqual({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      usage: { inputTokens: 1800, outputTokens: 650 },
      fallbackUsed: true,
      primaryProvider: 'gemini',
    });
  });

  it('throws 502 if LLM hallucinates an unknown ruleId or upgrades a defensive-violation team', async () => {
    const input = createHybridInput();
    // Make registration 910504 lose active profile -> defensiveViolation
    input.registrations[1].members[1].hasActiveProfile = false;
    input.registrations[1].members[1].profile = null;

    const mockProvider: AiProvider = {
      name: 'gemini',
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      complete: jest.fn().mockResolvedValue({
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        result: {
          summary: 'Tóm tắt.',
          rankedRegistrations: [
            {
              registrationId: 910501,
              rank: 1,
              fitScore: 90,
              recommendation: 'APPROVE',
              confidence: 0.9,
              reason: 'Tốt.',
              eligibilityRuleChecks: [
                { ruleId: 999999, status: 'PASS', detail: 'Hallucinated rule' },
              ],
            },
            {
              registrationId: 910504,
              rank: 2,
              fitScore: 50,
              recommendation: 'APPROVE', // Violates defensiveViolation -> must throw 502!
              confidence: 0.5,
              reason: 'Vẫn duyệt.',
            },
          ],
        },
      }),
    };

    const handler = new Ai002RegistrationReviewHandler(mockProvider);
    await expect(
      handler.execute(input, {
        requestId: 'req-hybrid-bad',
        taskCode: AI002_TASK_CODE,
        contractVersion: AI002_CONTRACT_VERSION,
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('propagates provider errors cleanly instead of silently falling back to baseline', async () => {
    const mockProvider: AiProvider = {
      name: 'gemini',
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      complete: jest
        .fn()
        .mockRejectedValue(
          new ServiceUnavailableException('AI provider (gemini) HTTP 503'),
        ),
    };

    const handler = new Ai002RegistrationReviewHandler(mockProvider);
    await expect(
      handler.execute(createHybridInput(), {
        requestId: 'req-hybrid-503',
        taskCode: AI002_TASK_CODE,
        contractVersion: AI002_CONTRACT_VERSION,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
