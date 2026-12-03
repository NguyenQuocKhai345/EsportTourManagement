import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AiTaskHandler } from '../../ai-contracts/ai-service.contract';
import { AiTaskRegistry } from './ai-task-registry';

describe('AiTaskRegistry', () => {
  const handler: AiTaskHandler = {
    taskCode: 'AI001',
    contractVersion: '1',
    description: 'Test capability',
    execute: jest.fn().mockResolvedValue({ ok: true }),
  };

  it('exposes only registered capabilities', () => {
    expect(new AiTaskRegistry([handler]).list()).toEqual([
      { taskCode: 'AI001', contractVersion: '1', description: 'Test capability' },
    ]);
    expect(new AiTaskRegistry([]).list()).toEqual([]);
  });

  it('rejects task codes that do not use AI00x format', () => {
    expect(() => new AiTaskRegistry([]).get('DEV-ECHO')).toThrow(
      BadRequestException,
    );
  });

  it('returns not found for a valid but unregistered task code', () => {
    expect(() => new AiTaskRegistry([]).get('AI001')).toThrow(
      NotFoundException,
    );
  });

  it('does not allow duplicate task codes', () => {
    expect(() => new AiTaskRegistry([handler, handler])).toThrow(
      'Duplicate AI task code registered: AI001',
    );
  });
});
