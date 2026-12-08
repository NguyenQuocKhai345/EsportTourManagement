import {
  AiCompletionRequest,
  AiCompletionResponse,
  AiProvider,
} from '../core/ai-provider.port';
import {
  mapProviderFetchError,
  mapProviderHttpError,
  parseProviderJsonResponse,
} from './json-response.util';

export interface OpenAiCompatibleProviderOptions {
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  defaultTemperature: number;
  defaultMaxTokens: number;
  useJsonMode: boolean;
  extraHeaders?: Record<string, string>;
}

interface OpenAiChatCompletionPayload {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
  error?: {
    message?: string;
  };
}

/**
 * Supports Groq, OpenRouter, and any OpenAI Chat Completions compatible API
 * using native fetch without external SDK lock-in.
 */
export class OpenAiCompatibleAiProvider implements AiProvider {
  readonly name: string;
  readonly model: string;

  constructor(private readonly options: OpenAiCompatibleProviderOptions) {
    this.name = options.providerName;
    this.model = options.model;
  }

  isConfigured(): boolean {
    return Boolean(
      this.options.baseUrl.trim() &&
        this.options.apiKey.trim() &&
        this.options.model.trim(),
    );
  }

  async complete<T = unknown>(
    request: AiCompletionRequest,
  ): Promise<AiCompletionResponse<T>> {
    const endpoint = `${this.options.baseUrl.replace(/\/$/, '')}/chat/completions`;
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
    if (request.systemPrompt) {
      messages.push({ role: 'system', content: request.systemPrompt });
    }
    messages.push({
      role: 'user',
      content: request.userPrompt ?? JSON.stringify(request.input ?? {}),
    });

    const body: Record<string, unknown> = {
      model: this.options.model,
      messages,
      temperature: request.temperature ?? this.options.defaultTemperature,
      max_tokens: request.maxOutputTokens ?? this.options.defaultMaxTokens,
    };
    if (this.options.useJsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${this.options.apiKey}`,
      ...(this.options.extraHeaders ?? {}),
    };

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error: any) {
      mapProviderFetchError(error, this.name);
    }

    const payload = (await response
      .json()
      .catch(() => null)) as OpenAiChatCompletionPayload | null;

    if (!response.ok) {
      const detail =
        typeof payload?.error?.message === 'string'
          ? payload.error.message.slice(0, 200)
          : undefined;
      mapProviderHttpError(response.status, this.name, detail);
    }

    const rawContent = payload?.choices?.[0]?.message?.content;
    const textContent =
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent
              .map((part) => (typeof part?.text === 'string' ? part.text : ''))
              .join('')
          : '';

    const result = parseProviderJsonResponse<T>(textContent, this.name);

    return {
      result,
      provider: this.name,
      model: payload?.model || this.options.model,
      usage: payload?.usage
        ? {
            inputTokens: payload.usage.prompt_tokens,
            outputTokens: payload.usage.completion_tokens,
          }
        : undefined,
    };
  }
}
