import {
  Body,
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Optional,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  AiDiagnosticsEcho,
  AiServiceHealth,
  AiTaskExecutionMeta,
  AiTaskResult,
} from '../../ai-contracts/ai-service.contract';
import { AiDiagnosticsEchoDto } from '../../ai-contracts/ai-diagnostics.dto';
import { AI_PROVIDER, AiProvider } from '../core/ai-provider.port';
import { AiTaskRegistry } from '../core/ai-task-registry';
import { AiInternalTokenGuard } from '../guards/ai-internal-token.guard';
import { AiTaskRequestDto } from '../dto/ai-task-request.dto';

@Controller()
@UseGuards(AiInternalTokenGuard)
export class AiInternalController {
  constructor(
    private readonly tasks: AiTaskRegistry,
    private readonly config: ConfigService,
    @Optional()
    @Inject(AI_PROVIDER)
    private readonly aiProvider?: AiProvider,
  ) {}

  @Get('health')
  health(): AiServiceHealth {
    const taskCount = this.tasks.list().length;
    const fallbackProvider = this.aiProvider?.fallbackProviderName ?? null;
    return {
      service: 'gametour-ai-service',
      status: 'ok',
      mode: taskCount > 0 ? 'tasks-enabled' : 'base-only',
      taskCount,
      diagnosticsEnabled: this.diagnosticsEnabled(),
      provider: this.aiProvider?.name ?? 'unconfigured',
      providerConfigured: Boolean(this.aiProvider?.isConfigured()),
      fallbackProvider,
      fallbackConfigured: Boolean(fallbackProvider),
    };
  }

  @Get('capabilities')
  capabilities() {
    return {
      service: 'gametour-ai-service',
      capabilities: this.tasks.list(),
    };
  }

  @Post('tasks')
  async executeTask(@Body() dto: AiTaskRequestDto): Promise<AiTaskResult> {
    const handler = this.tasks.get(dto.taskCode);
    if (handler.contractVersion !== dto.contractVersion) {
      throw new BadRequestException(
        `Contract version mismatch for ${dto.taskCode}: expected ${handler.contractVersion}.`,
      );
    }

    const startedAt = Date.now();
    let executionMeta: AiTaskExecutionMeta = {
      provider: handler.provider ?? null,
      model: handler.model ?? null,
    };
    const result = await handler.execute(dto.input, {
      requestId: dto.requestId,
      taskCode: dto.taskCode,
      contractVersion: dto.contractVersion,
      setExecutionMeta: (meta) => {
        executionMeta = {
          ...executionMeta,
          ...meta,
        };
      },
    });
    return {
      requestId: dto.requestId,
      taskCode: dto.taskCode,
      contractVersion: handler.contractVersion,
      status: 'COMPLETED',
      result,
      execution: {
        service: 'gametour-ai-service',
        handler: handler.constructor.name,
        provider: executionMeta.provider ?? null,
        model: executionMeta.model ?? null,
        durationMs: Date.now() - startedAt,
        ...(executionMeta.usage ? { usage: executionMeta.usage } : {}),
        ...(executionMeta.fallbackUsed !== undefined
          ? { fallbackUsed: executionMeta.fallbackUsed }
          : {}),
        ...(executionMeta.primaryProvider
          ? { primaryProvider: executionMeta.primaryProvider }
          : {}),
      },
    };
  }

  @Post('diagnostics/echo')
  diagnosticsEcho(@Body() dto: AiDiagnosticsEchoDto): AiDiagnosticsEcho {
    this.assertDiagnosticsEnabled();
    return {
      requestId: randomUUID(),
      echoedMessage: dto.message,
      execution: {
        service: 'gametour-ai-service',
        mode: 'diagnostic-only',
        providerCalled: false,
        steps: [
          'backend_sent_internal_request',
          'ai_service_verified_internal_token',
          'diagnostic_echo_handler_returned_response',
          'backend_received_response',
        ],
      },
    };
  }

  private diagnosticsEnabled() {
    return (
      this.config.get<string>('NODE_ENV') !== 'production' &&
      this.config.get<string>('AI_DIAGNOSTICS_ENABLED') === 'true'
    );
  }

  private assertDiagnosticsEnabled() {
    if (!this.diagnosticsEnabled()) {
      throw new NotFoundException('AI diagnostics are disabled.');
    }
  }
}
