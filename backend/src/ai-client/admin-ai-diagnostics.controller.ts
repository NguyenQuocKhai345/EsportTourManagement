import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorator/roles';
import { Role } from '../generated/prisma/enums';
import { AiDiagnosticsEchoDto } from '../ai-contracts/ai-diagnostics.dto';
import { AiServiceClient } from './ai-service.client';

@ApiTags('AI Service Diagnostics')
@ApiBearerAuth('accessToken')
@Controller({ path: 'admin/ai/diagnostics', version: '1' })
@Roles(Role.ADMIN)
export class AdminAiDiagnosticsController {
  constructor(private readonly aiService: AiServiceClient) {}

  @Get('health')
  health() {
    return this.aiService.health();
  }

  @Post('echo')
  echo(@Body() body: AiDiagnosticsEchoDto) {
    return this.aiService.diagnosticEcho(body);
  }
}
