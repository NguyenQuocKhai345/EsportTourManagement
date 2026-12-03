import { Module } from '@nestjs/common';
import { AdminAiDiagnosticsController } from './admin-ai-diagnostics.controller';
import { AiServiceClient } from './ai-service.client';

@Module({
  controllers: [AdminAiDiagnosticsController],
  providers: [AiServiceClient],
  exports: [AiServiceClient],
})
export class AiClientModule {}
