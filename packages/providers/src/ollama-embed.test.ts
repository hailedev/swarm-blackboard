import { ModelCallTraceSchema } from '@team/core';
import { describe, expect, it } from 'vitest';

import { describeOllamaEmbedError, embedWithOllama } from './ollama-embed';
import type { Fetch } from './ollama-preflight';
import type { ModelCallTrace } from './trace';

const TAGS = { role: 'eval-embed', runId: 'eval:test', round: 0 };

/** An embedding server: one vector per text, its first number the text's length. */
const server = (
  reply?: (input: string[]) => Response,
): { fetch: Fetch; seen: { url: string; model: string; input: string[] }[] } => {
  const seen: { url: string; model: string; input: string[] }[] = [];
  const fetch: Fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      model: string;
      input: string[];
    };
    seen.push({ url, model: body.model, input: body.input });
    return Promise.resolve(
      reply?.(body.input) ??
        new Response(
          JSON.stringify({
            embeddings: body.input.map((text) => [text.length, 1, 0]),
            prompt_eval_count: body.input.length * 4,
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    );
  };
  return { fetch, seen };
};

describe('embedWithOllama', () => {
  it('embeds every text in order, a batch to a request, and traces each request', async () => {
    const { fetch, seen } = server();
    const traces: ModelCallTrace[] = [];
    let clock = 1_000;
    const texts = ['a', 'bb', 'ccc', 'dddd', 'eeeee'];
    const result = await embedWithOllama({
      baseUrl: 'http://mini:11434/',
      model: 'mxbai-embed-large',
      texts,
      tags: TAGS,
      batchSize: 2,
      fetch,
      sink: (trace) => traces.push(trace),
      now: () => (clock += 10),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.vectors.map((vector) => vector[0])).toEqual([1, 2, 3, 4, 5]);
    expect(result.value.dimensions).toBe(3);
    expect(result.value.requests).toBe(3);
    expect(result.value.promptTokens).toBe(20);
    expect(seen.map((call) => call.input)).toEqual([['a', 'bb'], ['ccc', 'dddd'], ['eeeee']]);
    expect(seen[0]?.url).toBe('http://mini:11434/api/embed');
    expect(seen[0]?.model).toBe('mxbai-embed-large');

    expect(traces).toHaveLength(3);
    for (const trace of traces) expect(ModelCallTraceSchema.safeParse(trace).success).toBe(true);
    expect(traces[0]).toMatchObject({
      modelId: 'mxbai-embed-large',
      billing: 'local',
      tags: TAGS,
      outcome: 'ok',
      request: { system: '', prompt: 'a\nbb', maxOutputTokens: null },
      usage: { inputTokens: 8, outputTokens: 0, costUsd: 0 },
      actualInputTokens: 8,
      // The trace says how many vectors came back and how long each is, not the vectors.
      response: { embeddings: 2, dimensions: 3 },
      error: null,
    });
  });

  it('embeds nothing with no request', async () => {
    const { fetch, seen } = server();
    const result = await embedWithOllama({
      baseUrl: 'http://mini',
      model: 'm',
      texts: [],
      tags: TAGS,
      fetch,
    });
    expect(result).toEqual({
      ok: true,
      value: { vectors: [], dimensions: 0, promptTokens: 0, latencyMs: 0, requests: 0 },
    });
    expect(seen).toHaveLength(0);
  });

  it('ends on the first request the server refuses, with the refusal on the trace', async () => {
    const { fetch } = server(() => new Response('model "nope" not found', { status: 404 }));
    const traces: ModelCallTrace[] = [];
    const result = await embedWithOllama({
      baseUrl: 'http://mini',
      model: 'nope',
      texts: ['a', 'b', 'c'],
      tags: TAGS,
      batchSize: 1,
      fetch,
      sink: (trace) => traces.push(trace),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('invalid_request');
    expect(describeOllamaEmbedError(result.error, 'nope')).toContain('HTTP 404');
    expect(traces).toHaveLength(1);
    expect(traces[0]).toMatchObject({ outcome: 'invalid_request', usage: null, response: null });
    expect(ModelCallTraceSchema.safeParse(traces[0]).success).toBe(true);
  });

  it('refuses a reply with a vector missing or vectors of unequal length', async () => {
    const json = (value: unknown): Response =>
      new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    const short = await embedWithOllama({
      baseUrl: 'http://mini',
      model: 'm',
      texts: ['a', 'b'],
      tags: TAGS,
      fetch: server(() => json({ embeddings: [[1, 2]] })).fetch,
    });
    expect(!short.ok && short.error.kind).toBe('invalid_request');
    const ragged = await embedWithOllama({
      baseUrl: 'http://mini',
      model: 'm',
      texts: ['a', 'b'],
      tags: TAGS,
      fetch: server(() => json({ embeddings: [[1, 2], [1]] })).fetch,
    });
    expect(!ragged.ok && ragged.error.kind).toBe('invalid_request');
    const unreadable = await embedWithOllama({
      baseUrl: 'http://mini',
      model: 'm',
      texts: ['a'],
      tags: TAGS,
      fetch: server(() => json({ vectors: [] })).fetch,
    });
    expect(!unreadable.ok && unreadable.error.kind).toBe('invalid_request');
  });

  it('reports a server it cannot reach as a network failure', async () => {
    const result = await embedWithOllama({
      baseUrl: 'http://mini',
      model: 'm',
      texts: ['a'],
      tags: TAGS,
      fetch: () => Promise.reject(new Error('connect ECONNREFUSED')),
    });
    expect(result).toEqual({
      ok: false,
      error: { kind: 'network', message: 'connect ECONNREFUSED' },
    });
    if (!result.ok)
      expect(describeOllamaEmbedError(result.error, 'm')).toContain('could not be reached');
  });
});
