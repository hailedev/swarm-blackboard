import {
  err,
  isoFromMs,
  ok,
  type ModelCallTags,
  type Result,
  type TraceSink,
  type Usage,
} from '@team/core';
import { z } from 'zod';

import { OLLAMA_CHARS_PER_TOKEN, ollamaApiUrl } from './ollama';
import type { Fetch } from './ollama-preflight';

// Embeddings from an Ollama server (ADR-0022): `POST /api/embed`, a batch of texts at a
// time. It is a model call, so it lives here and is traced like one (CLAUDE.md rule 6):
// the texts as the prompt, the tokens the server counted, the time it took. The vectors
// themselves are not put in the trace: the caller keeps what it derives from them, and a
// few thousand vectors of a thousand numbers would be most of the trace table.

/** Texts sent in one request. */
export const OLLAMA_EMBED_BATCH = 64;
export const OLLAMA_EMBED_TIMEOUT_MS = 180_000;

export interface OllamaEmbedOptions {
  /** Server root, e.g. http://localhost:11434. */
  baseUrl: string;
  /** The tag of the embedding model, e.g. `mxbai-embed-large`. */
  model: string;
  texts: readonly string[];
  tags: ModelCallTags;
  sink?: TraceSink;
  batchSize?: number;
  fetch?: Fetch;
  /** For one request, a cold load of the model included. */
  timeoutMs?: number;
  now?: () => number;
}

export interface OllamaEmbedding {
  /** One vector per text, in the order given, as the server returned them. */
  vectors: number[][];
  dimensions: number;
  /** Prompt tokens the server counted over every request; 0 when it reported none. */
  promptTokens: number;
  latencyMs: number;
  requests: number;
}

export type OllamaEmbedError =
  { kind: 'network'; message: string } | { kind: 'invalid_request'; message: string };

const ReplySchema = z.object({
  embeddings: z.array(z.array(z.number()).min(1)),
  prompt_eval_count: z.number().nonnegative().optional(),
});

const usageOf = (promptTokens: number): Usage => ({
  inputTokens: promptTokens,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  reasoningTokens: 0,
  costUsd: 0,
});

/**
 * Embeds every text, `batchSize` to a request, in order. The first request that fails ends
 * it: an embedding stage is free to run again, so nothing partial is handed back.
 */
export const embedWithOllama = async (
  options: OllamaEmbedOptions,
): Promise<Result<OllamaEmbedding, OllamaEmbedError>> => {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const batchSize = Math.max(1, options.batchSize ?? OLLAMA_EMBED_BATCH);
  const url = `${ollamaApiUrl(options.baseUrl)}/embed`;
  const vectors: number[][] = [];
  let promptTokens = 0;
  let latencyMs = 0;
  let requests = 0;
  let dimensions = 0;

  for (let start = 0; start < options.texts.length; start += batchSize) {
    const batch = options.texts.slice(start, start + batchSize);
    const prompt = batch.join('\n');
    const startedMs = now();
    const trace = (
      outcome: 'ok' | OllamaEmbedError['kind'],
      tokens: number | null,
      response: unknown,
      error: string | null,
    ): void => {
      options.sink?.({
        at: isoFromMs(startedMs),
        modelId: options.model,
        billing: 'local',
        tags: options.tags,
        request: { system: '', prompt, maxOutputTokens: null },
        outcome,
        usage: tokens === null ? null : usageOf(tokens),
        estimate: {
          chars: prompt.length,
          charsPerToken: OLLAMA_CHARS_PER_TOKEN,
          tokens: Math.ceil(prompt.length / OLLAMA_CHARS_PER_TOKEN),
        },
        actualInputTokens: tokens !== null && tokens > 0 ? tokens : null,
        warnings: [],
        latencyMs: Math.max(0, now() - startedMs),
        response,
        error,
      });
    };
    const fail = (error: OllamaEmbedError): Result<OllamaEmbedding, OllamaEmbedError> => {
      trace(error.kind, null, null, error.message);
      return err(error);
    };

    requests += 1;
    let body: unknown;
    try {
      const reply = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: options.model, input: batch }),
        signal: AbortSignal.timeout(options.timeoutMs ?? OLLAMA_EMBED_TIMEOUT_MS),
      });
      if (!reply.ok) {
        const text = await reply.text();
        return fail({
          kind: 'invalid_request',
          message: `HTTP ${String(reply.status)}${text === '' ? '' : `: ${text.slice(0, 200)}`}`,
        });
      }
      body = await reply.json();
    } catch (cause) {
      return fail({
        kind: 'network',
        message: cause instanceof Error ? cause.message : 'unknown error',
      });
    }
    const parsed = ReplySchema.safeParse(body);
    if (!parsed.success) {
      return fail({ kind: 'invalid_request', message: 'a reply this code cannot read' });
    }
    const got = parsed.data.embeddings;
    const width = got[0]?.length ?? 0;
    if (
      got.length !== batch.length ||
      got.some((vector) => vector.length !== width) ||
      (dimensions !== 0 && width !== dimensions)
    ) {
      return fail({
        kind: 'invalid_request',
        message: `${String(got.length)} vectors for ${String(batch.length)} texts, or vectors of unequal length`,
      });
    }
    dimensions = width;
    const tokens = parsed.data.prompt_eval_count ?? 0;
    trace('ok', tokens, { embeddings: got.length, dimensions: width }, null);
    promptTokens += tokens;
    latencyMs += Math.max(0, now() - startedMs);
    vectors.push(...got);
  }
  return ok({ vectors, dimensions, promptTokens, latencyMs, requests });
};

export const describeOllamaEmbedError = (error: OllamaEmbedError, model: string): string =>
  error.kind === 'network'
    ? `the embedding model "${model}" could not be reached (${error.message})`
    : `the embedding model "${model}" refused the request (${error.message})`;
