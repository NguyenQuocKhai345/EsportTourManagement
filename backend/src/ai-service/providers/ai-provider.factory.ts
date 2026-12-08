import { ConfigService } from '@nestjs/config';
import { AiProvider, UnconfiguredAiProvider } from '../core/ai-provider.port';
import { GeminiAiProvider } from './gemini.provider';
import { OpenAiCompatibleAiProvider } from './openai-compatible.provider';

export type SupportedAiProviderName =
  | 'none'
  | 'groq'
  | 'openrouter'
  | 'openai-compatible'
  | 'gemini';

const DEFAULT_BASE_URLS: Record<
  Exclude<SupportedAiProviderName, 'none' | 'openai-compatible'>,
  string
> = {
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

function readNumber(
  config: ConfigService,
  key: string,
  fallback: number,
): number {
  const raw = config.get<string | number>(key);
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function createAiProvider(config: ConfigService): AiProvider {
  const providerRaw = (config.get<string>('AI_PROVIDER', 'none') || 'none')
    .trim()
    .toLowerCase();

  if (!providerRaw || providerRaw === 'none' || providerRaw === 'unconfigured') {
    return new UnconfiguredAiProvider();
  }

  const apiKey = config.get<string>('AI_API_KEY')?.trim() || '';
  const model = config.get<string>('AI_MODEL')?.trim() || '';
  const timeoutMs = readNumber(config, 'AI_PROVIDER_TIMEOUT_MS', 20000);
  const defaultTemperature = readNumber(config, 'AI_PROVIDER_TEMPERATURE', 0.2);
  const defaultMaxTokens = readNumber(config, 'AI_PROVIDER_MAX_TOKENS', 2048);
  const useJsonMode =
    (config.get<string>('AI_PROVIDER_JSON_MODE', 'true') || 'true')
      .trim()
      .toLowerCase() !== 'false';
  const configuredBaseUrl =
    config.get<string>('AI_PROVIDER_BASE_URL')?.trim() || '';

  if (!apiKey) {
    throw new Error(
      `AI_API_KEY is required when AI_PROVIDER=${providerRaw}.`,
    );
  }
  if (!model) {
    throw new Error(`AI_MODEL is required when AI_PROVIDER=${providerRaw}.`);
  }

  if (providerRaw === 'gemini') {
    return new GeminiAiProvider({
      baseUrl: configuredBaseUrl || DEFAULT_BASE_URLS.gemini,
      apiKey,
      model,
      timeoutMs,
      defaultTemperature,
      defaultMaxTokens,
    });
  }

  if (
    providerRaw === 'groq' ||
    providerRaw === 'openrouter' ||
    providerRaw === 'openai-compatible'
  ) {
    const baseUrl =
      configuredBaseUrl ||
      (providerRaw === 'openai-compatible'
        ? ''
        : DEFAULT_BASE_URLS[providerRaw]);
    if (!baseUrl) {
      throw new Error(
        'AI_PROVIDER_BASE_URL is required when AI_PROVIDER=openai-compatible.',
      );
    }

    const extraHeaders: Record<string, string> = {};
    if (providerRaw === 'openrouter') {
      extraHeaders['HTTP-Referer'] =
        config.get<string>('AI_OPENROUTER_REFERER')?.trim() ||
        'http://localhost:3000';
      extraHeaders['X-Title'] =
        config.get<string>('AI_OPENROUTER_TITLE')?.trim() ||
        'GameTour ETM AI Service';
    }

    return new OpenAiCompatibleAiProvider({
      providerName: providerRaw,
      baseUrl,
      apiKey,
      model,
      timeoutMs,
      defaultTemperature,
      defaultMaxTokens,
      useJsonMode,
      extraHeaders,
    });
  }

  throw new Error(
    `Unsupported AI_PROVIDER "${providerRaw}". Supported values: none, groq, openrouter, openai-compatible, gemini.`,
  );
}
