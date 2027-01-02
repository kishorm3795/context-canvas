import type { CSSProperties } from 'react';
import type {
  InferenceStreamRequest,
  StreamDoneEvent,
  StreamStartEvent,
  StreamTokenEvent,
} from '../types/graph';

export interface ParsedSseEvent {
  event: string;
  data: unknown;
}

export interface ParsedSseResult {
  events: ParsedSseEvent[];
  remainder: string;
}

export interface StreamInferenceCallbacks {
  onStart?: (payload: StreamStartEvent) => void;
  onToken?: (payload: StreamTokenEvent) => void;
  onDone?: (payload: StreamDoneEvent) => void;
}

export class InferenceStreamError extends Error {
  constructor(public readonly payload: unknown) {
    const record = typeof payload === 'object' && payload !== null
      ? payload as Record<string, unknown>
      : undefined;
    const message = [record?.message, record?.detail, record?.error, payload]
      .find((value): value is string => typeof value === 'string' && value.trim().length > 0);
    super(message ?? 'Inference stream failed');
    this.name = 'InferenceStreamError';
  }
}

export interface AttributionColorTier {
  tier: 'high' | 'medium' | 'low';
  label: 'High' | 'Medium' | 'Low';
  color: string;
  borderColor: string;
  backgroundColor: string;
  glowColor: string;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Pure, chunk-safe SSE parser supporting CRLF and LF line endings,
 * partial trailing frames, and `event:` / `data:` fields.
 */
export function parseSseBuffer(buffer: string): ParsedSseResult {
  if (!buffer) {
    return { events: [], remainder: '' };
  }

  const normalized = buffer.replace(/\r\n/g, '\n');
  const lastDelimiterIdx = normalized.lastIndexOf('\n\n');

  if (lastDelimiterIdx === -1) {
    return { events: [], remainder: normalized };
  }

  const completeBlock = normalized.slice(0, lastDelimiterIdx);
  const remainder = normalized.slice(lastDelimiterIdx + 2);
  const rawFrames = completeBlock.split(/\n{2,}/);
  const events: ParsedSseEvent[] = [];

  for (const frame of rawFrames) {
    if (!frame.trim()) continue;

    const lines = frame.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;

      if (line.startsWith('event:')) {
        const parsedName = line.slice(6).trim();
        if (parsedName) {
          eventName = parsedName;
        }
      } else if (line.startsWith('data:')) {
        let value = line.slice(5);
        if (value.startsWith(' ')) {
          value = value.slice(1);
        }
        dataLines.push(value);
      }
    }

    if (dataLines.length === 0) continue;

    const rawData = dataLines.join('\n');
    let parsedData: unknown = rawData;
    try {
      parsedData = JSON.parse(rawData);
    } catch {
      parsedData = rawData;
    }

    events.push({ event: eventName, data: parsedData });
  }

  return { events, remainder };
}

/**
 * Streams LLM inference from POST /api/inference/stream using ReadableStream SSE decoding.
 */
export async function streamInference(
  request: InferenceStreamRequest,
  callbacks: StreamInferenceCallbacks,
  signal?: AbortSignal
): Promise<StreamDoneEvent | null> {
  const response = await fetch('/api/inference/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const text = await response.text();
      if (text) detail = `${detail}: ${text}`;
    } catch {
      // ignore body read failure
    }
    throw new Error(detail);
  }

  if (!response.body) {
    throw new Error('Streaming response body is unavailable');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';
  let donePayload: StreamDoneEvent | null = null;
  let reachedEof = false;

  const dispatchEvents = (events: ParsedSseEvent[]) => {
    for (const evt of events) {
      signal?.throwIfAborted();
      if (evt.event === 'error') {
        throw new InferenceStreamError(evt.data);
      }
      // Only dispatch structured frames. parseSseBuffer deliberately retains
      // text payloads, but those are not valid start/token/done events.
      if (typeof evt.data !== 'object' || evt.data === null || Array.isArray(evt.data)) continue;
      if (evt.event === 'start') {
        callbacks.onStart?.(evt.data as StreamStartEvent);
      } else if (evt.event === 'token') {
        const token = evt.data as StreamTokenEvent;
        if (typeof token.token === 'string') callbacks.onToken?.(token);
      } else if (evt.event === 'done') {
        donePayload = evt.data as StreamDoneEvent;
        callbacks.onDone?.(donePayload);
      }
    }
  };

  try {
    while (true) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) {
        reachedEof = true;
        signal?.throwIfAborted();
        break;
      }

      sseBuffer += decoder.decode(value, { stream: true });
      const parsed = parseSseBuffer(sseBuffer);
      sseBuffer = parsed.remainder;
      dispatchEvents(parsed.events);
    }

    sseBuffer += decoder.decode();
    if (sseBuffer.trim().length > 0) {
      const flushed = parseSseBuffer(`${sseBuffer}\n\n`);
      dispatchEvents(flushed.events);
    }
  } finally {
    if (!reachedEof) {
      // Stop consuming the response on error, callback failure or abort.
      // A cleanup failure must not replace the original error.
      await reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // reader already released
    }
  }

  return donePayload;
}

/**
 * Maps a normalized [0.0, 1.0] attribution score to its semantic color tier.
 */
export function getAttributionColorTier(score: number): AttributionColorTier {
  const s = clamp01(score);

  if (s > 0.75) {
    return {
      tier: 'high',
      label: 'High',
      color: '#FF3366',
      borderColor: 'rgba(255, 51, 102, 0.45)',
      backgroundColor: 'rgba(255, 51, 102, 0.16)',
      glowColor: 'rgba(255, 51, 102, 0.75)',
    };
  }

  if (s > 0.4) {
    return {
      tier: 'medium',
      label: 'Medium',
      color: '#FFB800',
      borderColor: 'rgba(255, 184, 0, 0.45)',
      backgroundColor: 'rgba(255, 184, 0, 0.16)',
      glowColor: 'rgba(255, 184, 0, 0.6)',
    };
  }

  return {
    tier: 'low',
    label: 'Low',
    color: '#38BDF8',
    borderColor: 'rgba(56, 189, 248, 0.35)',
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    glowColor: 'rgba(56, 189, 248, 0.4)',
  };
}

/**
 * Returns inline CSS styles for token-level attention intensity [0.0, 1.0],
 * avoiding dynamic Tailwind class construction that could be purged at build time.
 */
export function getTokenHeatStyle(score: number): CSSProperties {
  const s = clamp01(score);

  if (s < 0.15) {
    return {
      backgroundColor: 'transparent',
      borderColor: 'transparent',
      color: '#CBD5E1',
    };
  }

  if (s <= 0.4) {
    const alpha = (0.12 + ((s - 0.15) / 0.25) * 0.14).toFixed(3);
    return {
      backgroundColor: `rgba(56, 189, 248, ${alpha})`,
      borderColor: 'rgba(56, 189, 248, 0.32)',
      color: '#E0F2FE',
    };
  }

  if (s <= 0.75) {
    const alpha = (0.18 + ((s - 0.4) / 0.35) * 0.18).toFixed(3);
    return {
      backgroundColor: `rgba(255, 184, 0, ${alpha})`,
      borderColor: 'rgba(255, 184, 0, 0.42)',
      color: '#FEF3C7',
    };
  }

  const alpha = (0.24 + ((s - 0.75) / 0.25) * 0.22).toFixed(3);
  return {
    backgroundColor: `rgba(255, 51, 102, ${alpha})`,
    borderColor: 'rgba(255, 51, 102, 0.55)',
    color: '#FFE4E6',
  };
}
