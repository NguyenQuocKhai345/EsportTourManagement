import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';

@Injectable()
export class AiInternalTokenGuard implements CanActivate {
  constructor(private readonly config: ConfigService) { }

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string>('AI_INTERNAL_TOKEN')?.trim() || '';
    const received = String(
      context.switchToHttp().getRequest().headers['x-ai-service-token'] || '',
    );

    if (expected.length < 32) {
      throw new UnauthorizedException('AI service internal token is not configured.');
    }

    const expectedBuffer = Buffer.from(expected);
    const receivedBuffer = Buffer.from(received);
    if (
      expectedBuffer.length !== receivedBuffer.length ||
      !timingSafeEqual(expectedBuffer, receivedBuffer)
    ) {
      throw new UnauthorizedException('Invalid AI service token.');
    }
    return true;
  }
}
