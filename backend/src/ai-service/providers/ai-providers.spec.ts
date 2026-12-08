import {
  BadGatewayException,
  GatewayTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createAiProvider } from './ai-provider.factory';
import { FallbackAiProvider } from './fallback.provider';
import { GeminiAiProvider } from './gemini.provider';
import { OpenAiCompatibleAiProvider } from './openai-compatible.provider';

function makeConfig(values: Record<string, string>) {
  return {
    get: (key: string, fallback?: unknown) =>
      values[key] !== undefined ? values[key] : fallback,
  } as any;
}

describe('AI Providers & Factory', () => {
  beforeEach(() => jest.restoreAllMocks());

  describe('createAiProvider', () => {
    it('returns UnconfiguredAiProvider when AI_PROVIDER is none or unset', () => {
      const provider = createAiProvider(makeConfig({}));
      expect(provider.name).toBe('unconfigured');
      expect(provider.isConfigured()).toBe(false);
    });

    it('throws clear errors when key, model, or base URL is missing', () => {
      expect(() =>
        createAiProvider(makeConfig({ AI_PROVIDER: 'groq', AI_MODEL: 'llama' })),
      ).toThrow('AI_API_KEY is required');
      expect(() =>
        createAiProvider(makeConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'k' })),
      ).toThrow('AI_MODEL is required');
      expect(() =>
        createAiProvider(
          makeConfig({
            AI_PROVIDER: 'openai-compatible',
            AI_API_KEY: 'k',
            AI_MODEL: 'm',
          }),
        ),
      ).toThrow('AI_PROVIDER_BASE_URL is required');
      expect(() =>
        createAiProvider(makeConfig({ AI_PROVIDER: 'unknown-vendor', AI_API_KEY: 'k', AI_MODEL: 'm' })),
      ).toThrow('Unsupported AI_PROVIDER');
    });

    it('creates configured Groq, OpenRouter, and Gemini providers', () => {
      const groq = createAiProvider(
        makeConfig({
          AI_PROVIDER: 'groq',
          AI_API_KEY: 'test-key',
          AI_MODEL: 'llama-3.3-70b-versatile',
        }),
      );
      expect(groq).toBeInstanceOf(OpenAiCompatibleAiProvider);
      expect(groq.name).toBe('groq');
      expect(groq.isConfigured()).toBe(true);

      const gemini = createAiProvider(
        makeConfig({
          AI_PROVIDER: 'gemini',
          AI_API_KEY: 'test-key',
          AI_MODEL: 'gemini-3.5-flash-lite',
        }),
      );
      expect(gemini).toBeInstanceOf(GeminiAiProvider);
      expect(gemini.name).toBe('gemini');
      expect(gemini.isConfigured()).toBe(true);

      const withFallback = createAiProvider(
        makeConfig({
          AI_PROVIDER: 'gemini',
          AI_API_KEY: 'gemini-key',
          AI_MODEL: 'gemini-3.5-flash-lite',
          AI_FALLBACK_PROVIDER: 'groq',
          AI_FALLBACK_API_KEY: 'groq-key',
          AI_FALLBACK_MODEL: 'llama-3.3-70b-versatile',
        }),
      );
      expect(withFallback).toBeInstanceOf(FallbackAiProvider);
      expect(withFallback.name).toBe('gemini');
      expect(withFallback.fallbackProviderName).toBe('groq');
    });
  });

  describe('FallbackAiProvider', () => {
    it('returns primary response with fallbackUsed=false when primary succeeds', async () => {
      const primary = {
        name: 'gemini',
        model: 'gemini-3.5-flash-lite',
        isConfigured: () => true,
        complete: jest.fn().mockResolvedValue({
          provider: 'gemini',
          model: 'gemini-3.5-flash-lite',
          result: { summary: 'from gemini' },
        }),
      };
      const fallback = {
        name: 'groq',
        model: 'llama-3.3-70b-versatile',
        isConfigured: () => true,
        complete: jest.fn(),
      };

      const res = await new FallbackAiProvider(primary, fallback).complete({
        taskCode: 'AI001',
        contractVersion: '1.0',
        requestId: 'fb-1',
      });

      expect(res.provider).toBe('gemini');
      expect(res.fallbackUsed).toBe(false);
      expect(fallback.complete).not.toHaveBeenCalled();
    });

    it('fails over to backup Groq provider when primary Gemini returns 503', async () => {
      const primary = {
        name: 'gemini',
        model: 'gemini-3.5-flash-lite',
        isConfigured: () => true,
        complete: jest
          .fn()
          .mockRejectedValue(
            new ServiceUnavailableException('Gemini high demand (HTTP 503)'),
          ),
      };
      const fallback = {
        name: 'groq',
        model: 'llama-3.3-70b-versatile',
        isConfigured: () => true,
        complete: jest.fn().mockResolvedValue({
          provider: 'groq',
          model: 'llama-3.3-70b-versatile',
          result: { summary: 'from groq backup' },
          usage: { inputTokens: 300, outputTokens: 120 },
        }),
      };

      const res = await new FallbackAiProvider(primary, fallback).complete({
        taskCode: 'AI001',
        contractVersion: '1.0',
        requestId: 'fb-2',
      });

      expect(primary.complete).toHaveBeenCalledTimes(1);
      expect(fallback.complete).toHaveBeenCalledTimes(1);
      expect(res.provider).toBe('groq');
      expect(res.model).toBe('llama-3.3-70b-versatile');
      expect(res.fallbackUsed).toBe(true);
      expect(res.primaryProvider).toBe('gemini');
      expect(res.result).toEqual({ summary: 'from groq backup' });
    });

    it('propagates error when both primary and fallback fail', async () => {
      const primary = {
        name: 'gemini',
        model: 'gemini-3.5-flash-lite',
        isConfigured: () => true,
        complete: jest
          .fn()
          .mockRejectedValue(new ServiceUnavailableException('Gemini 503')),
      };
      const fallback = {
        name: 'groq',
        model: 'llama-3.3-70b-versatile',
        isConfigured: () => true,
        complete: jest
          .fn()
          .mockRejectedValue(new ServiceUnavailableException('Groq 429')),
      };

      await expect(
        new FallbackAiProvider(primary, fallback).complete({
          taskCode: 'AI001',
          contractVersion: '1.0',
          requestId: 'fb-3',
        }),
      ).rejects.toThrow(ServiceUnavailableException);
    });
  });

  describe('OpenAiCompatibleAiProvider', () => {
    const provider = new OpenAiCompatibleAiProvider({
      providerName: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: 'fake-test-key',
      model: 'llama-3.3-70b-versatile',
      timeoutMs: 5000,
      defaultTemperature: 0.2,
      defaultMaxTokens: 1024,
      useJsonMode: true,
    });

    it('parses JSON response (including markdown code fence) and returns token usage', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({
            model: 'llama-3.3-70b-versatile',
            choices: [
              {
                message: {
                  content: '```json\n{"summary":"ok","rankedCandidates":[]}\n```',
                },
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 45 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

      const res = await provider.complete<{ summary: string }>({
        taskCode: 'AI001',
        contractVersion: '1.0',
        requestId: 'req-1',
        systemPrompt: 'sys',
        userPrompt: 'usr',
      });

      expect(res.provider).toBe('groq');
      expect(res.model).toBe('llama-3.3-70b-versatile');
      expect(res.result).toEqual({ summary: 'ok', rankedCandidates: [] });
      expect(res.usage).toEqual({ inputTokens: 120, outputTokens: 45 });
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://api.groq.com/openai/v1/chat/completions',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('maps 401 to 502, 429 to 503, timeout to 504, and invalid JSON to 502', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
          status: 401,
        }),
      );
      await expect(
        provider.complete({ taskCode: 'AI001', contractVersion: '1.0', requestId: '1' }),
      ).rejects.toThrow(BadGatewayException);

      jest.spyOn(global, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), {
          status: 429,
        }),
      );
      await expect(
        provider.complete({ taskCode: 'AI001', contractVersion: '1.0', requestId: '2' }),
      ).rejects.toThrow(ServiceUnavailableException);

      const timeoutErr = new Error('timed out');
      timeoutErr.name = 'TimeoutError';
      jest.spyOn(global, 'fetch').mockRejectedValueOnce(timeoutErr);
      await expect(
        provider.complete({ taskCode: 'AI001', contractVersion: '1.0', requestId: '3' }),
      ).rejects.toThrow(GatewayTimeoutException);

      jest.spyOn(global, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'not valid json {{{' } }],
          }),
          { status: 200 },
        ),
      );
      await expect(
        provider.complete({ taskCode: 'AI001', contractVersion: '1.0', requestId: '4' }),
      ).rejects.toThrow(BadGatewayException);
    });
  });

  describe('GeminiAiProvider', () => {
    const provider = new GeminiAiProvider({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'fake-gemini-key',
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
      defaultTemperature: 0.2,
      defaultMaxTokens: 1024,
    });

    it('sends key in x-goog-api-key header (not URL), parses JSON, and extracts usage', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: '{"summary":"gemini ok","rankedCandidates":[]}' }],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 80 },
          }),
          { status: 200 },
        ),
      );

      const res = await provider.complete({
        taskCode: 'AI001',
        contractVersion: '1.0',
        requestId: 'req-g1',
        systemPrompt: 'sys',
        userPrompt: 'usr',
      });

      expect(res.provider).toBe('gemini');
      expect(res.model).toBe('gemini-3.5-flash-lite');
      expect(res.usage).toEqual({ inputTokens: 200, outputTokens: 80 });
      const calledUrl = String(fetchSpy.mock.calls[0][0]);
      expect(calledUrl).not.toContain('fake-gemini-key');
      const headers = fetchSpy.mock.calls[0][1]?.headers as Record<string, string>;
      expect(headers['x-goog-api-key']).toBe('fake-gemini-key');
    });

    it('maps 429 quota exceeded to 503 and malformed JSON to 502', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
          status: 429,
        }),
      );
      await expect(
        provider.complete({ taskCode: 'AI001', contractVersion: '1.0', requestId: 'g2' }),
      ).rejects.toThrow(ServiceUnavailableException);

      jest.spyOn(global, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'plain text only' }] } }],
          }),
          { status: 200 },
        ),
      );
      await expect(
        provider.complete({ taskCode: 'AI001', contractVersion: '1.0', requestId: 'g3' }),
      ).rejects.toThrow(BadGatewayException);
    });
  });
});
