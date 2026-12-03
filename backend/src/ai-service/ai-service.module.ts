import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AI_TASK_HANDLERS, AiTaskRegistry } from './core/ai-task-registry';
import { AI_PROVIDER, UnconfiguredAiProvider } from './core/ai-provider.port';
import { AiInternalController } from './controllers/ai-internal.controller';
import { AiInternalTokenGuard } from './guards/ai-internal-token.guard';

@Module({
  // The standalone AI process has its own configuration file, separate from the API.
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env.ai' })],
  controllers: [AiInternalController],
  providers: [
    AiInternalTokenGuard,
    AiTaskRegistry,
    { provide: AI_TASK_HANDLERS, useValue: [] },
    { provide: AI_PROVIDER, useClass: UnconfiguredAiProvider },
  ],
})
export class AiServiceModule {}
