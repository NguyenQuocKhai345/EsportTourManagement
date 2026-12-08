export const AI_PROVIDER = Symbol('AI_PROVIDER');

export interface AiCompletionRequest {
  taskCode: string;
  contractVersion: string;
  requestId: string;
  systemPrompt?: string;
  userPrompt?: string;
  input?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface AiCompletionResponse<T = unknown> {
  result: T;
  provider: string;
  model: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
  fallbackUsed?: boolean;
  primaryProvider?: string;
}

/** Provider boundary. Concrete external APIs can be added without changing task contracts. */
export interface AiProvider {
  readonly name: string;
  readonly model: string | null;
  readonly fallbackProviderName?: string | null;
  isConfigured(): boolean;
  complete<T = unknown>(request: AiCompletionRequest): Promise<AiCompletionResponse<T>>;
}

/** Default provider when AI_PROVIDER=none; tasks stay on deterministic/baseline mode or report unconfigured. */
export class UnconfiguredAiProvider implements AiProvider {
  readonly name = 'unconfigured';
  readonly model = null;

  isConfigured() {
    return false;
  }

  async complete<T>(): Promise<AiCompletionResponse<T>> {
    throw new Error('No AI provider has been selected or configured.');
  }
}
