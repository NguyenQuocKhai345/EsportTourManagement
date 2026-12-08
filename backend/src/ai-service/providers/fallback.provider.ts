import { Logger } from '@nestjs/common';
import {
  AiCompletionRequest,
  AiCompletionResponse,
  AiProvider,
} from '../core/ai-provider.port';

/**
 * Wraps a primary LLM provider (e.g. Gemini) with an explicitly configured
 * backup provider (e.g. Groq). If the primary fails (503 high demand, 429 rate
 * limit, timeout, invalid JSON, etc.), it fails over transparently to the
 * backup and marks `fallbackUsed: true` in the response metadata.
 */
export class FallbackAiProvider implements AiProvider {
  private readonly logger = new Logger(FallbackAiProvider.name);
  readonly name: string;
  readonly model: string | null;
  readonly fallbackProviderName: string;

  constructor(
    private readonly primary: AiProvider,
    private readonly fallback: AiProvider,
  ) {
    this.name = primary.name;
    this.model = primary.model;
    this.fallbackProviderName = fallback.name;
  }

  isConfigured(): boolean {
    return this.primary.isConfigured() || this.fallback.isConfigured();
  }

  async complete<T = unknown>(
    request: AiCompletionRequest,
  ): Promise<AiCompletionResponse<T>> {
    try {
      const primaryResponse = await this.primary.complete<T>(request);
      return {
        ...primaryResponse,
        fallbackUsed: false,
      };
    } catch (primaryError: any) {
      const primaryReason =
        typeof primaryError?.message === 'string'
          ? primaryError.message
          : 'primary provider failed';
      this.logger.warn(
        `Primary AI provider (${this.primary.name}) failed for ${request.taskCode} [${request.requestId}]: ${primaryReason}. Failing over to backup provider (${this.fallback.name}).`,
      );

      const fallbackResponse = await this.fallback.complete<T>(request);
      return {
        ...fallbackResponse,
        fallbackUsed: true,
        primaryProvider: this.primary.name,
      };
    }
  }
}
