import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AI_TASK_HANDLERS, AiTaskRegistry } from './core/ai-task-registry';
import { AI_PROVIDER } from './core/ai-provider.port';
import { AiInternalController } from './controllers/ai-internal.controller';
import { AiInternalTokenGuard } from './guards/ai-internal-token.guard';
import { createAiProvider } from './providers/ai-provider.factory';
import { Ai001CandidateRankingHandler } from './tasks/ai001/ai001-candidate-ranking.handler';

@Module({
  // The standalone AI process has its own configuration file, separate from the API.
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env.ai' })],
  controllers: [AiInternalController],
  providers: [
    AiInternalTokenGuard,
    {
      provide: AI_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => createAiProvider(config),
    },
    Ai001CandidateRankingHandler,
    AiTaskRegistry,
    {
      provide: AI_TASK_HANDLERS,
      inject: [Ai001CandidateRankingHandler],
      useFactory: (ai001: Ai001CandidateRankingHandler) => [ai001],
    },
  ],
})
export class AiServiceModule {}
