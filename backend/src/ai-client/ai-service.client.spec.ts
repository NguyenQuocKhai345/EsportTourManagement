import {
  BadGatewayException,
  GatewayTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiServiceClient } from './ai-service.client';

describe('AiServiceClient', () => {
  const token = 'test-internal-ai-token-with-32-characters';
  const configValues: Record<string, string> = {
    AI_SERVICE_URL: 'http://127.0.0.1:8000/internal/ai/v1',
    AI_INTERNAL_TOKEN: token,
    AI_SERVICE_TIMEOUT_MS: '1000',
    AI_DIAGNOSTICS_ENABLED: 'true',
    NODE_ENV: 'development',
  };

  beforeEach(() => jest.restoreAllMocks());

  it('calls the separate AI service with the internal token and unwraps its envelope', async () => {
    const echoData = {
      requestId: 'req-1',
      echoedMessage: 'hello',
      execution: { service: 'gametour-ai-service', mode: 'diagnostic-only', providerCalled: false, steps: [] },
    };
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ success: true, statusCode: 200, data: echoData }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const client = new AiServiceClient({
      get: (key: string, fallback?: string) => configValues[key] ?? fallback,
    } as any);

    await expect(client.diagnosticEcho({ message: 'hello' })).resolves.toEqual(echoData);
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/internal/ai/v1/diagnostics/echo',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({}),
      }),
    );
    const requestHeaders = new Headers(fetchSpy.mock.calls[0][1]?.headers);
    expect(requestHeaders.get('x-ai-service-token')).toBe(token);
  });

  it('maps unreachable AI service failures to 503', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new TypeError('connection refused'));
    const client = new AiServiceClient({
      get: (key: string, fallback?: string) => configValues[key] ?? fallback,
    } as any);

    await expect(client.health()).rejects.toThrow(ServiceUnavailableException);
  });

  it('maps AI service error envelopes to 502', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ success: false, statusCode: 404, message: 'No task.' }),
        { status: 404, headers: { 'content-type': 'application/json' } },
      ),
    );
    const client = new AiServiceClient({
      get: (key: string, fallback?: string) => configValues[key] ?? fallback,
    } as any);

    await expect(client.health()).rejects.toThrow(BadGatewayException);
  });

  it('executes registered AI tasks via POST /tasks with the internal token', async () => {
    const taskResult = {
      requestId: '11111111-1111-4111-8111-111111111111',
      taskCode: 'AI001',
      contractVersion: '1.0',
      status: 'COMPLETED',
      result: { rankedCandidates: [] },
      execution: {
        service: 'gametour-ai-service',
        handler: 'Ai001CandidateRankingHandler',
        provider: 'rule-based-baseline',
        model: 'ai001-deterministic-v1',
        durationMs: 4,
      },
    };
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ success: true, statusCode: 201, data: taskResult }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      ),
    );
    const client = new AiServiceClient({
      get: (key: string, fallback?: string) => configValues[key] ?? fallback,
    } as any);

    await expect(
      client.executeTask({
        requestId: taskResult.requestId,
        taskCode: 'AI001',
        contractVersion: '1.0',
        input: { sample: true },
      }),
    ).resolves.toEqual(taskResult);
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/internal/ai/v1/tasks',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('preserves 503 and 504 errors propagated from AI Service', async () => {
    const client = new AiServiceClient({
      get: (key: string, fallback?: string) => configValues[key] ?? fallback,
    } as any);

    jest.spyOn(global, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ success: false, statusCode: 503, message: 'Rate limit exceeded' }),
        { status: 503, headers: { 'content-type': 'application/json' } },
      ),
    );
    await expect(client.health()).rejects.toThrow(ServiceUnavailableException);

    jest.spyOn(global, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ success: false, statusCode: 504, message: 'Provider timeout' }),
        { status: 504, headers: { 'content-type': 'application/json' } },
      ),
    );
    await expect(client.health()).rejects.toThrow(GatewayTimeoutException);
  });
});
