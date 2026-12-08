import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AiServiceModule } from './ai-service.module';
import { AppExceptionFilter } from '../format-response/errors/app-exception.filter';
import { TransformInterceptor } from '../format-response/success/transform.interceptor';
import { Reflector } from '@nestjs/core';

async function bootstrap() {
  const app = await NestFactory.create(AiServiceModule);
  const config = app.get(ConfigService);
  const internalToken = config.get<string>('AI_INTERNAL_TOKEN')?.trim() || '';
  if (internalToken.length < 32) {
    throw new Error('AI_INTERNAL_TOKEN must contain at least 32 characters.');
  }

  app.setGlobalPrefix('internal/ai/v1');
  app.useGlobalFilters(new AppExceptionFilter());
  app.useGlobalInterceptors(new TransformInterceptor(app.get(Reflector)));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = Number(config.get('AI_PORT', 8000));
  const host = config.get<string>('AI_HOST', '0.0.0.0');
  await app.listen(port, host);
  process.stdout.write(`GameTour AI Service listening on ${host}:${port}\n`);
}

void bootstrap();
