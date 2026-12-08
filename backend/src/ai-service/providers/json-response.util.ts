import {
  BadGatewayException,
  GatewayTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';

export function stripMarkdownJsonFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) {
    return fenced[1].trim();
  }
  return trimmed;
}

export function parseProviderJsonResponse<T = unknown>(
  rawText: string | undefined | null,
  providerName: string,
): T {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new BadGatewayException(
      `AI provider (${providerName}) returned an empty response.`,
    );
  }

  const cleaned = stripMarkdownJsonFence(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new BadGatewayException(
      `AI provider (${providerName}) returned invalid JSON.`,
    );
  }

  if (parsed === null || typeof parsed !== 'object') {
    throw new BadGatewayException(
      `AI provider (${providerName}) JSON response must be an object or array.`,
    );
  }
  return parsed as T;
}

export function mapProviderFetchError(error: any, providerName: string): never {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    throw new GatewayTimeoutException(
      `AI provider (${providerName}) did not respond before timeout.`,
    );
  }
  throw new ServiceUnavailableException(
    `AI provider (${providerName}) is unreachable.`,
  );
}

export function mapProviderHttpError(
  status: number,
  providerName: string,
  detail?: string,
): never {
  const suffix = detail ? ` (${detail})` : '';
  if (status === 401 || status === 403) {
    throw new BadGatewayException(
      `AI provider (${providerName}) authentication failed. Check AI_API_KEY in backend/.env.ai.${suffix}`,
    );
  }
  if (status === 429) {
    throw new ServiceUnavailableException(
      `AI provider (${providerName}) rate limit or free-tier quota exceeded. Try again later.${suffix}`,
    );
  }
  if (status === 504 || status === 408) {
    throw new GatewayTimeoutException(
      `AI provider (${providerName}) timed out (HTTP ${status}).${suffix}`,
    );
  }
  if (status >= 500) {
    throw new ServiceUnavailableException(
      `AI provider (${providerName}) service error (HTTP ${status}).${suffix}`,
    );
  }
  throw new BadGatewayException(
    `AI provider (${providerName}) rejected the request (HTTP ${status}).${suffix}`,
  );
}
