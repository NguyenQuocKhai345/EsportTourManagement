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

export interface GeminiProviderOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  defaultTemperature: number;
  defaultMaxTokens: number;
}

interface GeminiGenerateContentPayload {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
  error?: {
    message?: string;
  };
}

/**
 * Google Gemini REST API adapter using header-based API key authentication
 * (x-goog-api-key) so keys are never placed in request URLs.
 */
export class GeminiAiProvider implements AiProvider {
  readonly name = 'gemini';
  readonly model: string;

  constructor(private readonly options: GeminiProviderOptions) {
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
    const base = this.options.baseUrl.replace(/\/$/, '');
    const endpoint = `${base}/models/${encodeURIComponent(this.options.model)}:generateContent`;

    const body: Record<string, unknown> = {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: request.userPrompt ?? JSON.stringify(request.input ?? {}),
            },
          ],
        },
      ],
      generationConfig: {
        temperature: request.temperature ?? this.options.defaultTemperature,
        maxOutputTokens:
          request.maxOutputTokens ?? this.options.defaultMaxTokens,
        responseMimeType: 'application/json',
      },
    };

    if (request.systemPrompt) {
      body.systemInstruction = {
        parts: [{ text: request.systemPrompt }],
      };
    }

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.options.apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error: any) {
      mapProviderFetchError(error, this.name);
    }

    const payload = (await response
      .json()
      .catch(() => null)) as GeminiGenerateContentPayload | null;

    if (!response.ok) {
      const detail =
        typeof payload?.error?.message === 'string'
          ? payload.error.message.slice(0, 200)
          : undefined;
      mapProviderHttpError(response.status, this.name, detail);
    }

    const parts = payload?.candidates?.[0]?.content?.parts ?? [];
    const textContent = parts
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('');

    const result = parseProviderJsonResponse<T>(textContent, this.name);

    return {
      result,
      provider: this.name,
      model: this.options.model,
      usage: payload?.usageMetadata
        ? {
            inputTokens: payload.usageMetadata.promptTokenCount,
            outputTokens: payload.usageMetadata.candidatesTokenCount,
          }
        : undefined,
    };
  }
}
