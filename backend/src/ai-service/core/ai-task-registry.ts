import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AiCapabilityDescriptor,
  AiTaskHandler,
} from '../../ai-contracts/ai-service.contract';

export const AI_TASK_HANDLERS = Symbol('AI_TASK_HANDLERS');

@Injectable()
export class AiTaskRegistry {
  private readonly handlers = new Map<string, AiTaskHandler>();

  constructor(
    @Optional()
    @Inject(AI_TASK_HANDLERS)
    handlers: AiTaskHandler[] = [],
  ) {
    for (const handler of handlers) {
      if (this.handlers.has(handler.taskCode)) {
        throw new Error(`Duplicate AI task code registered: ${handler.taskCode}`);
      }
      this.handlers.set(handler.taskCode, handler);
    }
  }

  list(): AiCapabilityDescriptor[] {
    return [...this.handlers.values()].map((handler) => ({
      taskCode: handler.taskCode,
      contractVersion: handler.contractVersion,
      description: handler.description ?? 'No description provided.',
    }));
  }

  get(taskCode: string): AiTaskHandler {
    if (!/^AI\d{3}$/.test(taskCode)) {
      throw new BadRequestException('taskCode must use the AI00x format.');
    }
    const handler = this.handlers.get(taskCode);
    if (!handler) {
      throw new NotFoundException(`AI task ${taskCode} is not registered yet.`);
    }
    return handler;
  }
}
