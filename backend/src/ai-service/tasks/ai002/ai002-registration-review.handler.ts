import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import {
  AI002_CONTRACT_VERSION,
  AI002_TASK_CODE,
  Ai002CategoryRegistrationReviewInput,
  Ai002CategoryRegistrationReviewResult,
  validateAi002Input,
} from '../../../ai-contracts/ai002-registration-review.contract';
import {
  AiTaskContext,
  AiTaskHandler,
} from '../../../ai-contracts/ai-service.contract';
import { AI_PROVIDER, AiProvider } from '../../core/ai-provider.port';
import { evaluateAi002CategoryBaseline } from './ai002-baseline.evaluator';
import { validateAndMergeAi002LlmOutput } from './ai002-llm-output.validator';
import { buildAi002HybridPrompts } from './ai002-prompt.builder';

@Injectable()
export class Ai002RegistrationReviewHandler
  implements
    AiTaskHandler<
      Ai002CategoryRegistrationReviewInput,
      Ai002CategoryRegistrationReviewResult
    >
{
  readonly taskCode = AI002_TASK_CODE;
  readonly contractVersion = AI002_CONTRACT_VERSION;
  readonly description =
    'Đánh giá, xếp hạng và đề xuất các đội đăng ký (PENDING) phù hợp nhất cho một hạng mục dựa trên điều kiện mềm, tài liệu thể lệ và 2 nguồn rating (AI002 - hỗ trợ rule-based baseline và Hybrid LLM).';
  readonly provider = 'rule-based-baseline';
  readonly model = 'ai002-deterministic-v1';

  constructor(
    @Optional()
    @Inject(AI_PROVIDER)
    private readonly aiProvider?: AiProvider,
  ) {}

  async execute(
    rawInput: Ai002CategoryRegistrationReviewInput,
    context: AiTaskContext,
  ): Promise<Ai002CategoryRegistrationReviewResult> {
    let input: Ai002CategoryRegistrationReviewInput;
    try {
      input = validateAi002Input(rawInput);
    } catch (error: any) {
      throw new BadRequestException(
        error?.message || 'Invalid AI002 input payload.',
      );
    }

    const baseline = evaluateAi002CategoryBaseline(input);

    if (!this.aiProvider || !this.aiProvider.isConfigured()) {
      context.setExecutionMeta?.({
        provider: this.provider,
        model: this.model,
      });
      return baseline.result;
    }

    const { systemPrompt, userPrompt } = buildAi002HybridPrompts(
      input,
      baseline.result,
      baseline.defensiveViolationRegIds,
      baseline.seriousSoftRiskRegIds,
    );

    const completion = await this.aiProvider.complete<unknown>({
      taskCode: this.taskCode,
      contractVersion: this.contractVersion,
      requestId: context.requestId,
      systemPrompt,
      userPrompt,
    });

    const hybridResult = validateAndMergeAi002LlmOutput(
      completion.result,
      input,
      baseline.result,
      baseline.defensiveViolationRegIds,
      baseline.seriousSoftRiskRegIds,
    );

    context.setExecutionMeta?.({
      provider: completion.provider,
      model: completion.model,
      usage: completion.usage,
      fallbackUsed: completion.fallbackUsed,
      primaryProvider: completion.primaryProvider,
    });

    return hybridResult;
  }
}
