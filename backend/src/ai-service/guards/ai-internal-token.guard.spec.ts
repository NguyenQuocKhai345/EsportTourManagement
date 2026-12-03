import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { AiInternalTokenGuard } from './ai-internal-token.guard';

describe('AiInternalTokenGuard', () => {
  const token = 'test-internal-ai-token-with-32-characters';
  const contextFor = (received?: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ headers: { 'x-ai-service-token': received } }),
      }),
    }) as ExecutionContext;

  it('allows the configured internal service token', () => {
    const config = { get: jest.fn().mockReturnValue(token) };
    const guard = new AiInternalTokenGuard(config as any);

    expect(guard.canActivate(contextFor(token))).toBe(true);
  });

  it('rejects missing or mismatched tokens', () => {
    const config = { get: jest.fn().mockReturnValue(token) };
    const guard = new AiInternalTokenGuard(config as any);

    expect(() => guard.canActivate(contextFor())).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(contextFor('wrong-token'))).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects an unset or weak service secret', () => {
    const config = { get: jest.fn().mockReturnValue('short') };
    const guard = new AiInternalTokenGuard(config as any);

    expect(() => guard.canActivate(contextFor('short'))).toThrow(
      UnauthorizedException,
    );
  });
});
