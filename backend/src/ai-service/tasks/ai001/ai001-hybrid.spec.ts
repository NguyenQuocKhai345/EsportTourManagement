import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import {
  AI001_CONTRACT_VERSION,
  AI001_TASK_CODE,
  Ai001CandidateRankingInput,
} from '../../../ai-contracts/ai001-candidate-ranking.contract';
import { AiProvider } from '../../core/ai-provider.port';
import { Ai001CandidateRankingHandler } from './ai001-candidate-ranking.handler';

describe('Ai001CandidateRankingHandler (Phase 2 Hybrid LLM & Anti-Hallucination)', () => {
  function makeInput(): Ai001CandidateRankingInput {
    return {
      evaluatedAt: '2026-12-08T10:00:00.000Z',
      game: {
        id: 1,
        name: 'VALORANT',
        slug: 'valorant',
        participationType: 'TEAM',
      },
      category: {
        id: 10,
        name: 'VALORANT Sinh Viên',
        minPlayers: 5,
        maxPlayers: 6,
        rankMin: { id: 1, name: 'Vàng 1', sortOrder: 10, rankScore: 45 },
        rankMax: { id: 2, name: 'Kim Cương 3', sortOrder: 20, rankScore: 78 },
        eligibilityNotes: 'Cần người giao tiếp mic tốt và đánh Controller.',
        eligibilityRules: [
          {
            name: 'Mic giao tiếp',
            description: 'Bắt buộc có mic khi đấu giải.',
            isRequired: true,
          },
        ],
      },
      team: {
        id: 50,
        name: 'Skyline',
        currentMemberCount: 4,
        openSlots: 2,
        rosterSummary: {
          profiledMemberCount: 4,
          averageGameRating: 70,
          averageSystemRating: 72,
          averageRankScore: 68,
        },
      },
      candidates: [
        {
          joinRequestId: 501,
          requestedAt: '2026-12-07T08:00:00.000Z',
          message: 'Mình main Controller (Omen/Viper), có mic và rảnh cuối tuần.',
          hasActiveProfile: true,
          profile: {
            gameRating: 74,
            gameRatingUpdatedAt: '2026-12-05T00:00:00.000Z',
            systemRating: 75,
            systemRatingUpdatedAt: '2026-12-06T00:00:00.000Z',
            currentRank: {
              id: 18,
              name: 'Kim Cương 1',
              tier: 'Kim Cương',
              sortOrder: 18,
              rankScore: 72,
            },
            rankPoints: 30,
            rankSeason: 'E9A3',
            rankUpdatedAt: '2026-12-05T00:00:00.000Z',
            yearsPlaying: 3,
            matchesPlayed: 700,
            winRate: 54,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 9,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 10,
            latestVerifiedMatchAt: '2026-12-06T00:00:00.000Z',
          },
        },
        {
          // Over rankMax -> hardIneligible
          joinRequestId: 502,
          requestedAt: '2026-12-07T09:00:00.000Z',
          message: 'Immortal 3 gánh team.',
          hasActiveProfile: true,
          profile: {
            gameRating: 93,
            gameRatingUpdatedAt: '2026-12-07T00:00:00.000Z',
            systemRating: 92,
            systemRatingUpdatedAt: '2026-12-07T00:00:00.000Z',
            currentRank: {
              id: 26,
              name: 'Bất Tử 3',
              tier: 'Bất Tử',
              sortOrder: 26,
              rankScore: 95,
            },
            rankPoints: 250,
            rankSeason: 'E9A3',
            rankUpdatedAt: '2026-12-07T00:00:00.000Z',
            yearsPlaying: 4,
            matchesPlayed: 1500,
            winRate: 60,
          },
          systemRatingEvidence: {
            verifiedMatchCount: 5,
            adminAdjustmentCount: 0,
            userProvidedCount: 1,
            totalHistoryCount: 6,
            latestVerifiedMatchAt: '2026-12-05T00:00:00.000Z',
          },
        },
      ],
    };
  }

  function makeMockProvider(completeImpl: () => Promise<any>): AiProvider {
    return {
      name: 'groq',
      model: 'llama-3.3-70b-versatile',
      isConfigured: () => true,
      complete: completeImpl as AiProvider['complete'],
    };
  }

  it('runs HYBRID_LLM mode, grounds numeric facts from code, and reports provider/model/usage metadata', async () => {
    const provider = makeMockProvider(async () => ({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      usage: { inputTokens: 640, outputTokens: 210 },
      result: {
        summary:
          'Ứng viên 501 phù hợp rõ ràng nhất vì đúng vai trò Controller, có mic và hợp khoảng rank; ứng viên 502 vượt trần rank hạng mục.',
        rankedCandidates: [
          {
            joinRequestId: 501,
            rank: 1,
            score: 88.5,
            confidence: 0.91,
            preferredRatingSource: 'BALANCED',
            eligibilityStatus: 'ELIGIBLE',
            reason:
              'Đúng vai trò Controller đội đang cần, có mic giao tiếp và 9 trận xác thực ổn định.',
            ratingExplanation:
              'Cả Game Rating (mới cập nhật 3 ngày trước) và System Rating (9 trận xác thực) đều đồng thuận cao.',
            strengths: ['Đúng vai trò Controller và có mic theo yêu cầu hạng mục.'],
            risks: [],
          },
          {
            joinRequestId: 502,
            rank: 2,
            score: 25,
            confidence: 0.78,
            preferredRatingSource: 'GAME_RATING',
            eligibilityStatus: 'INELIGIBLE',
            reason: 'Rank Bất Tử 3 vượt quá giới hạn Kim Cương 3 của hạng mục.',
            ratingExplanation:
              'Trình độ thực tế cao nhưng không thể đăng ký do vượt khoảng rank cho phép.',
            strengths: ['Kinh nghiệm thi đấu cao.'],
            risks: ['Vượt giới hạn rank tối đa của hạng mục.'],
          },
        ],
      },
    }));

    const setExecutionMeta = jest.fn();
    const handler = new Ai001CandidateRankingHandler(provider);
    const result = await handler.execute(makeInput(), {
      requestId: 'req-hybrid-1',
      taskCode: AI001_TASK_CODE,
      contractVersion: AI001_CONTRACT_VERSION,
      setExecutionMeta,
    });

    expect(result.evaluationMode).toBe('HYBRID_LLM');
    expect(result.rankedCandidates[0].joinRequestId).toBe(501);
    expect(result.rankedCandidates[0].score).toBe(88.5);
    expect(result.rankedCandidates[0].confidenceLevel).toBe('HIGH');
    // Grounded code-measured facts are preserved verbatim
    expect(result.rankedCandidates[0].ratingAssessment.verifiedMatchCount).toBe(9);
    expect(result.rankedCandidates[0].ratingAssessment.gameRatingAgeDays).toBe(3);
    expect(setExecutionMeta).toHaveBeenCalledWith({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      usage: { inputTokens: 640, outputTokens: 210 },
    });
  });

  it('rejects hallucinated joinRequestIds or missing candidates with 502', async () => {
    const provider = makeMockProvider(async () => ({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      result: {
        summary: 'Bad output',
        rankedCandidates: [
          {
            joinRequestId: 999,
            rank: 1,
            score: 80,
            confidence: 0.8,
            preferredRatingSource: 'GAME_RATING',
            eligibilityStatus: 'ELIGIBLE',
            reason: 'Hallucinated ID',
            ratingExplanation: 'n/a',
            strengths: [],
            risks: [],
          },
          {
            joinRequestId: 502,
            rank: 2,
            score: 20,
            confidence: 0.7,
            preferredRatingSource: 'GAME_RATING',
            eligibilityStatus: 'INELIGIBLE',
            reason: 'Over rank',
            ratingExplanation: 'n/a',
            strengths: [],
            risks: [],
          },
        ],
      },
    }));

    const handler = new Ai001CandidateRankingHandler(provider);
    await expect(
      handler.execute(makeInput(), {
        requestId: 'req-bad-id',
        taskCode: AI001_TASK_CODE,
        contractVersion: AI001_CONTRACT_VERSION,
      }),
    ).rejects.toThrow(BadGatewayException);
  });

  it('rejects LLM output that upgrades a hard-ineligible candidate to ELIGIBLE or ranks INELIGIBLE above ELIGIBLE', async () => {
    // Case 1: LLM upgrades over-rank candidate 502 to ELIGIBLE
    const providerUpgrade = makeMockProvider(async () => ({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      result: {
        summary: 'Upgraded ineligible',
        rankedCandidates: [
          {
            joinRequestId: 502,
            rank: 1,
            score: 95,
            confidence: 0.9,
            preferredRatingSource: 'GAME_RATING',
            eligibilityStatus: 'ELIGIBLE',
            reason: 'Very high rating',
            ratingExplanation: 'High rating',
            strengths: [],
            risks: [],
          },
          {
            joinRequestId: 501,
            rank: 2,
            score: 80,
            confidence: 0.85,
            preferredRatingSource: 'BALANCED',
            eligibilityStatus: 'ELIGIBLE',
            reason: 'Good fit',
            ratingExplanation: 'Good',
            strengths: [],
            risks: [],
          },
        ],
      },
    }));

    await expect(
      new Ai001CandidateRankingHandler(providerUpgrade).execute(makeInput(), {
        requestId: 'req-upgrade',
        taskCode: AI001_TASK_CODE,
        contractVersion: AI001_CONTRACT_VERSION,
      }),
    ).rejects.toThrow(BadGatewayException);

    // Case 2: LLM keeps 502 INELIGIBLE but still ranks 502 at rank 1 ahead of ELIGIBLE 501
    const providerBadOrder = makeMockProvider(async () => ({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      result: {
        summary: 'Bad order',
        rankedCandidates: [
          {
            joinRequestId: 502,
            rank: 1,
            score: 90,
            confidence: 0.9,
            preferredRatingSource: 'GAME_RATING',
            eligibilityStatus: 'INELIGIBLE',
            reason: 'Over rank but strong',
            ratingExplanation: 'Over rank',
            strengths: [],
            risks: [],
          },
          {
            joinRequestId: 501,
            rank: 2,
            score: 85,
            confidence: 0.9,
            preferredRatingSource: 'BALANCED',
            eligibilityStatus: 'ELIGIBLE',
            reason: 'Eligible fit',
            ratingExplanation: 'Balanced',
            strengths: [],
            risks: [],
          },
        ],
      },
    }));

    await expect(
      new Ai001CandidateRankingHandler(providerBadOrder).execute(makeInput(), {
        requestId: 'req-order',
        taskCode: AI001_TASK_CODE,
        contractVersion: AI001_CONTRACT_VERSION,
      }),
    ).rejects.toThrow(BadGatewayException);
  });

  it('propagates provider 429/503 failures directly with no silent fallback', async () => {
    const provider = makeMockProvider(async () => {
      throw new ServiceUnavailableException('Rate limit exceeded.');
    });
    const handler = new Ai001CandidateRankingHandler(provider);
    await expect(
      handler.execute(makeInput(), {
        requestId: 'req-429',
        taskCode: AI001_TASK_CODE,
        contractVersion: AI001_CONTRACT_VERSION,
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });
});
