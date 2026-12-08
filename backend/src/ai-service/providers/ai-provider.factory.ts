import { ConfigService } from '@nestjs/config';
import { AiProvider, UnconfiguredAiProvider } from '../core/ai-provider.port';
import { FallbackAiProvider } from './fallback.provider';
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

interface SingleProviderKeys {
  providerKey: string;
  apiKeyKey: string;
  modelKey: string;
  baseUrlKey: string;
  jsonModeKey: string;
}

function buildSingleProvider(
  config: ConfigService,
  keys: SingleProviderKeys,
  shared: {
    timeoutMs: number;
    defaultTemperature: number;
    defaultMaxTokens: number;
  },
): AiProvider | null {
  const providerRaw = (config.get<string>(keys.providerKey, 'none') || 'none')
    .trim()
    .toLowerCase();

  if (!providerRaw || providerRaw === 'none' || providerRaw === 'unconfigured') {
    return null;
  }

  const apiKey = config.get<string>(keys.apiKeyKey)?.trim() || '';
  const model = config.get<string>(keys.modelKey)?.trim() || '';
  const configuredBaseUrl =
    config.get<string>(keys.baseUrlKey)?.trim() || '';
  const useJsonMode =
    (config.get<string>(keys.jsonModeKey, 'true') || 'true')
      .trim()
      .toLowerCase() !== 'false';

  if (!apiKey) {
    throw new Error(
      `${keys.apiKeyKey} is required when ${keys.providerKey}=${providerRaw}.`,
    );
  }
  if (!model) {
    throw new Error(
      `${keys.modelKey} is required when ${keys.providerKey}=${providerRaw}.`,
    );
  }

  if (providerRaw === 'gemini') {
    return new GeminiAiProvider({
      baseUrl: configuredBaseUrl || DEFAULT_BASE_URLS.gemini,
      apiKey,
      model,
      timeoutMs: shared.timeoutMs,
      defaultTemperature: shared.defaultTemperature,
      defaultMaxTokens: shared.defaultMaxTokens,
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
        `${keys.baseUrlKey} is required when ${keys.providerKey}=openai-compatible.`,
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
      timeoutMs: shared.timeoutMs,
      defaultTemperature: shared.defaultTemperature,
      defaultMaxTokens: shared.defaultMaxTokens,
      useJsonMode,
      extraHeaders,
    });
  }

  throw new Error(
    `Unsupported ${keys.providerKey} "${providerRaw}". Supported values: none, groq, openrouter, openai-compatible, gemini.`,
  );
}

export function createAiProvider(config: ConfigService): AiProvider {
  const shared = {
    timeoutMs: readNumber(config, 'AI_PROVIDER_TIMEOUT_MS', 20000),
    defaultTemperature: readNumber(config, 'AI_PROVIDER_TEMPERATURE', 0.2),
    defaultMaxTokens: readNumber(config, 'AI_PROVIDER_MAX_TOKENS', 2048),
  };

  const primary = buildSingleProvider(
    config,
    {
      providerKey: 'AI_PROVIDER',
      apiKeyKey: 'AI_API_KEY',
      modelKey: 'AI_MODEL',
      baseUrlKey: 'AI_PROVIDER_BASE_URL',
      jsonModeKey: 'AI_PROVIDER_JSON_MODE',
    },
    shared,
  );

  if (!primary) {
    return new UnconfiguredAiProvider();
  }

  const fallback = buildSingleProvider(
    config,
    {
      providerKey: 'AI_FALLBACK_PROVIDER',
      apiKeyKey: 'AI_FALLBACK_API_KEY',
      modelKey: 'AI_FALLBACK_MODEL',
      baseUrlKey: 'AI_FALLBACK_BASE_URL',
      jsonModeKey: 'AI_FALLBACK_JSON_MODE',
    },
    shared,
  );

  if (fallback) {
    return new FallbackAiProvider(primary, fallback);
  }

  return primary;
}
