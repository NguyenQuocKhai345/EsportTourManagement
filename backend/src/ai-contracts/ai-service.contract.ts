export interface AiTaskRequest<TInput = Record<string, unknown>> {
  requestId: string;
  taskCode: `AI${string}`;
  contractVersion: string;
  input: TInput;
}

export interface AiTaskExecutionUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface AiTaskExecutionMeta {
  provider?: string | null;
  model?: string | null;
  usage?: AiTaskExecutionUsage;
  fallbackUsed?: boolean;
  primaryProvider?: string | null;
}

export interface AiTaskContext {
  requestId: string;
  taskCode: string;
  contractVersion: string;
  setExecutionMeta?: (meta: AiTaskExecutionMeta) => void;
}

export interface AiTaskHandler<TInput = unknown, TResult = unknown> {
  readonly taskCode: `AI${string}`;
  readonly contractVersion: string;
  readonly description?: string;
  readonly provider?: string | null;
  readonly model?: string | null;
  execute(input: TInput, context: AiTaskContext): Promise<TResult>;
}

export interface AiCapabilityDescriptor {
  taskCode: string;
  contractVersion: string;
  description: string;
}

export interface AiTaskResult<TResult = unknown> {
  requestId: string;
  taskCode: string;
  contractVersion: string;
  status: 'COMPLETED';
  result: TResult;
  execution: {
    service: 'gametour-ai-service';
    handler: string;
    provider: string | null;
    model: string | null;
    durationMs: number;
    usage?: AiTaskExecutionUsage;
    fallbackUsed?: boolean;
    primaryProvider?: string | null;
  };
}

export interface AiServiceHealth {
  service: 'gametour-ai-service';
  status: 'ok';
  mode: 'base-only' | 'tasks-enabled';
  taskCount: number;
  diagnosticsEnabled: boolean;
  provider: string;
  providerConfigured: boolean;
  fallbackProvider?: string | null;
  fallbackConfigured?: boolean;
}

export interface AiDiagnosticsEcho {
  requestId: string;
  echoedMessage: string;
  execution: {
    service: 'gametour-ai-service';
    mode: 'diagnostic-only';
    providerCalled: false;
    steps: string[];
  };
}
