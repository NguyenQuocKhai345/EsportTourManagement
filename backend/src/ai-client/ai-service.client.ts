import {
  BadGatewayException,
  GatewayTimeoutException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AiDiagnosticsEcho,
  AiServiceHealth,
  AiTaskRequest,
  AiTaskResult,
} from '../ai-contracts/ai-service.contract';
import { AiDiagnosticsEchoDto } from '../ai-contracts/ai-diagnostics.dto';

interface AiServiceEnvelope<T> {
  success: boolean;
  statusCode: number;
  message?: string;
  data?: T;
}

@Injectable()
export class AiServiceClient {
  constructor(private readonly config: ConfigService) {}

  async health(): Promise<AiServiceHealth> {
    return this.request<AiServiceHealth>('/health', { method: 'GET' });
  }

  async diagnosticEcho(input: AiDiagnosticsEchoDto): Promise<AiDiagnosticsEcho> {
    this.assertDiagnosticsEnabled();
    return this.request<AiDiagnosticsEcho>('/diagnostics/echo', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async executeTask<TInput, TResult>(
    request: AiTaskRequest<TInput>,
  ): Promise<AiTaskResult<TResult>> {
    return this.request<AiTaskResult<TResult>>('/tasks', {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const baseUrl = (
      this.config.get<string>(
        'AI_SERVICE_URL',
        'http://127.0.0.1:8000/internal/ai/v1',
      ) || ''
    ).replace(/\/$/, '');
    const token = this.config.get<string>('AI_INTERNAL_TOKEN')?.trim() || '';
    if (!baseUrl || token.length < 32) {
      throw new ServiceUnavailableException(
        'AI Service client is not configured. Check AI_SERVICE_URL and AI_INTERNAL_TOKEN.',
      );
    }

    const timeoutMs = Number(this.config.get('AI_SERVICE_TIMEOUT_MS', 10000));
    let response: Response;
    try {
      const headers = new Headers(init.headers || {});
      headers.set('x-ai-service-token', token);
      if (init.body) headers.set('content-type', 'application/json');
      response = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error: any) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new GatewayTimeoutException('AI Service did not respond before timeout.');
      }
      throw new ServiceUnavailableException('AI Service is unreachable.');
    }

    const envelope = (await response.json().catch(() => null)) as AiServiceEnvelope<T> | null;
    if (!response.ok || !envelope?.success || envelope.data === undefined) {
      const message =
        typeof envelope?.message === 'string'
          ? envelope.message
          : `AI Service returned HTTP ${response.status}.`;
      if (response.status === 503) {
        throw new ServiceUnavailableException(message);
      }
      if (response.status === 504) {
        throw new GatewayTimeoutException(message);
      }
      throw new BadGatewayException(message);
    }
    return envelope.data;
  }

  private assertDiagnosticsEnabled() {
    if (
      this.config.get<string>('NODE_ENV') === 'production' ||
      this.config.get<string>('AI_DIAGNOSTICS_ENABLED') !== 'true'
    ) {
      throw new ServiceUnavailableException(
        'AI diagnostic endpoints are disabled outside enabled development environments.',
      );
    }
  }
}
