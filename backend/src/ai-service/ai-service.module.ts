import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AI_TASK_HANDLERS, AiTaskRegistry } from './core/ai-task-registry';
import { AI_PROVIDER, UnconfiguredAiProvider } from './core/ai-provider.port';
import { AiInternalController } from './controllers/ai-internal.controller';
import { AiInternalTokenGuard } from './guards/ai-internal-token.guard';
import { Ai001CandidateRankingHandler } from './tasks/ai001/ai001-candidate-ranking.handler';

@Module({
  // The standalone AI process has its own configuration file, separate from the API.
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env.ai' })],
  controllers: [AiInternalController],
  providers: [
    AiInternalTokenGuard,
    Ai001CandidateRankingHandler,
    AiTaskRegistry,
    {
      provide: AI_TASK_HANDLERS,
      inject: [Ai001CandidateRankingHandler],
      useFactory: (ai001: Ai001CandidateRankingHandler) => [ai001],
    },
    { provide: AI_PROVIDER, useClass: UnconfiguredAiProvider },
  ],
})
export class AiServiceModule {}
