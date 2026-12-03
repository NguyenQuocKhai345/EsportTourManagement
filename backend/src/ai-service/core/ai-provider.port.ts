export const AI_PROVIDER = Symbol('AI_PROVIDER');

export interface AiCompletionRequest {
  taskCode: string;
  contractVersion: string;
  requestId: string;
  input: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export interface AiCompletionResponse<T = unknown> {
  result: T;
  provider: string;
  model: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

/** Provider boundary. Concrete external APIs can be added without changing task contracts. */
export interface AiProvider {
  readonly name: string;
  isConfigured(): boolean;
  complete<T = unknown>(request: AiCompletionRequest): Promise<AiCompletionResponse<T>>;
}

/** The base service intentionally has no external provider configured yet. */
export class UnconfiguredAiProvider implements AiProvider {
  readonly name = 'unconfigured';

  isConfigured() {
    return false;
  }

  async complete<T>(): Promise<AiCompletionResponse<T>> {
    throw new Error('No AI provider has been selected or configured.');
  }
}
