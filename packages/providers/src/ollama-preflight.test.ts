import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  describeOllamaModel,
  describeOllamaPreflightError,
  listLoadedOllamaModels,
  listOllamaModels,
  preflightOllama,
  probeOllamaFormat,
  probeOllamaThinking,
  unloadOllamaModel,
  type Fetch,
} from './ollama-preflight';

interface Seen {
  url: string;
  method: string;
  body: unknown;
}

// A fetch stand-in keyed by the path after /api; records every call.
const fakeFetch = (
  routes: Record<string, (body: unknown) => Response | Promise<Response>>,
): { fetch: Fetch; seen: Seen[] } => {
  const seen: Seen[] = [];
  const fetch: Fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = url.slice(url.indexOf('/api') + 4);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    seen.push({ url, method: init?.method ?? 'GET', body });
    const route = routes[path];
    if (route === undefined) return Promise.resolve(new Response('not found', { status: 404 }));
    return Promise.resolve(route(body));
  };
  return { fetch, seen };
};

const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

describe('preflightOllama', () => {
  it('reports the version, checks each distinct tag and warms every model', async () => {
    const { fetch, seen } = fakeFetch({
      '/version': () => json({ version: '0.40.15' }),
      '/show': () => json({ details: {} }),
      '/generate': () => json({ done: true }),
    });
    const result = await preflightOllama({
      baseUrl: 'http://mini:11434',
      models: ['a', 'b', 'a'],
      fetch,
      keepAlive: '5m',
    });
    expect(result).toEqual({ ok: true, value: { version: '0.40.15', models: ['a', 'b'] } });
    expect(seen.map((s) => [s.method, s.url.slice(s.url.indexOf('/api'))])).toEqual([
      ['GET', '/api/version'],
      ['POST', '/api/show'],
      ['POST', '/api/show'],
      ['POST', '/api/generate'],
      ['POST', '/api/generate'],
    ]);
    expect(seen[3]?.body).toEqual({ model: 'a', keep_alive: '5m' });
  });

  it('skips the warm-up when asked', async () => {
    const { fetch, seen } = fakeFetch({
      '/version': () => json({ nope: true }),
      '/show': () => json({}),
    });
    const result = await preflightOllama({
      baseUrl: 'http://mini:11434',
      models: ['a'],
      fetch,
      warm: false,
    });
    expect(result.ok && result.value.version).toBe('unknown');
    expect(seen.length).toBe(2);
  });

  it('tells an unreachable server, a missing tag and a failed load apart', async () => {
    const down = fakeFetch({});
    down.fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    const unreachable = await preflightOllama({
      baseUrl: 'http://mini:11434',
      models: ['a'],
      fetch: down.fetch,
    });
    expect(!unreachable.ok && unreachable.error).toEqual({
      kind: 'unreachable',
      baseUrl: 'http://mini:11434',
      message: 'ECONNREFUSED',
    });

    const badStatus = fakeFetch({ '/version': () => new Response('', { status: 502 }) });
    const bad = await preflightOllama({
      baseUrl: 'http://mini:11434',
      models: [],
      fetch: badStatus.fetch,
    });
    expect(!bad.ok && bad.error).toMatchObject({ kind: 'unreachable', message: 'HTTP 502' });

    const notPulled = fakeFetch({
      '/version': () => json({ version: '1' }),
      '/show': (body) =>
        (body as { model: string }).model === 'b' ? json({ error: 'not found' }, 404) : json({}),
      '/generate': () => json({}),
    });
    const missing = await preflightOllama({
      baseUrl: 'http://mini:11434',
      models: ['a', 'b'],
      fetch: notPulled.fetch,
    });
    expect(!missing.ok && missing.error).toEqual({ kind: 'missing_model', model: 'b' });

    const cannotLoad = fakeFetch({
      '/version': () => json({ version: '1' }),
      '/show': () => json({}),
      '/generate': () => new Response('oom', { status: 500 }),
    });
    const load = await preflightOllama({
      baseUrl: 'http://mini:11434',
      models: ['a'],
      fetch: cannotLoad.fetch,
    });
    expect(!load.ok && load.error).toEqual({
      kind: 'load_failed',
      model: 'a',
      message: 'HTTP 500',
    });

    expect(
      describeOllamaPreflightError({ kind: 'unreachable', baseUrl: 'u', message: 'm' }),
    ).toContain('OLLAMA_BASE_URL');
    expect(describeOllamaPreflightError({ kind: 'missing_model', model: 'x' })).toContain(
      'agents.yaml',
    );
    expect(
      describeOllamaPreflightError({ kind: 'load_failed', model: 'x', message: 'm' }),
    ).toContain('x');
  });
});

describe('listOllamaModels', () => {
  const tags = {
    models: [
      {
        name: 'qwen3.6:35b-mlx',
        digest: 'e92a3e94bbca',
        size: 23_600_000_000,
        modified_at: '2026-09-05T13:01:50+10:00',
        details: { quantization_level: 'nvfp4', format: 'safetensors' },
      },
      { name: 'llama3.3:70b', digest: 'a6eb4748fd29' },
    ],
  };

  it('reads the version and every tag with its digest, with two GETs and nothing else', async () => {
    const { fetch, seen } = fakeFetch({
      '/version': () => json({ version: '0.40.16' }),
      '/tags': () => json(tags),
    });
    const listed = await listOllamaModels({ baseUrl: 'http://mini:11434/', fetch });
    expect(listed).toEqual({
      ok: true,
      value: {
        version: '0.40.16',
        models: [
          {
            name: 'qwen3.6:35b-mlx',
            digest: 'e92a3e94bbca',
            sizeBytes: 23_600_000_000,
            parameterSize: null,
            quantization: 'nvfp4',
            format: 'safetensors',
            modifiedAt: '2026-09-05T13:01:50+10:00',
          },
          {
            name: 'llama3.3:70b',
            digest: 'a6eb4748fd29',
            sizeBytes: null,
            parameterSize: null,
            quantization: null,
            format: null,
            modifiedAt: null,
          },
        ],
      },
    });
    expect(seen.map((s) => [s.method, s.url])).toEqual([
      ['GET', 'http://mini:11434/api/version'],
      ['GET', 'http://mini:11434/api/tags'],
    ]);
  });

  it('says unreachable for a server that is down, refuses, or answers something else', async () => {
    const down = await listOllamaModels({
      baseUrl: 'http://mini:11434',
      fetch: () => Promise.reject(new Error('ECONNREFUSED')),
    });
    expect(!down.ok && down.error).toEqual({
      kind: 'unreachable',
      baseUrl: 'http://mini:11434',
      message: 'ECONNREFUSED',
    });

    const refused = fakeFetch({
      '/version': () => json({ version: '1' }),
      '/tags': () => new Response('', { status: 503 }),
    });
    const bad = await listOllamaModels({ baseUrl: 'http://mini:11434', fetch: refused.fetch });
    expect(!bad.ok && bad.error).toMatchObject({ kind: 'unreachable', message: 'tags: HTTP 503' });

    const odd = fakeFetch({
      '/version': () => json({ version: '1' }),
      '/tags': () => json({ models: [{ name: 'no-digest' }] }),
    });
    const unread = await listOllamaModels({ baseUrl: 'http://mini:11434', fetch: odd.fetch });
    expect(!unread.ok && unread.error).toMatchObject({
      kind: 'unreachable',
      message: 'tags: a reply this code cannot read',
    });
  });

  it('keeps going without a version it cannot read', async () => {
    const { fetch } = fakeFetch({
      '/version': () => json({ nope: true }),
      '/tags': () => json({ models: [] }),
    });
    const listed = await listOllamaModels({ baseUrl: 'http://mini:11434', fetch });
    expect(listed).toEqual({ ok: true, value: { version: 'unknown', models: [] } });
  });
});

describe('probeOllamaFormat', () => {
  const schema = z.object({ answer: z.enum(['yes', 'no']), score: z.int().min(1).max(5) });

  it('sends the JSON schema as format and reports whether each reply honoured it', async () => {
    const replies = ['{"answer":"yes","score":3}', '{"answer":"maybe","score":3}', 'not json'];
    let n = 0;
    const { fetch, seen } = fakeFetch({
      '/chat': () =>
        json({
          message: { content: replies[n++] ?? '' },
          done_reason: 'stop',
          prompt_eval_count: 40,
          eval_count: 12,
        }),
    });
    let t = 0;
    const results = await probeOllamaFormat({
      baseUrl: 'http://mini:11434',
      model: 'm',
      schema,
      system: 'answer',
      prompts: ['p1', 'p2', 'p3'],
      think: true,
      numPredict: 256,
      fetch,
      now: () => (t += 10),
    });
    expect(
      results.map((r) => [r.ok, r.json, r.valid, r.doneReason, r.evalCount, r.latencyMs]),
    ).toEqual([
      [true, true, true, 'stop', 12, 10],
      [true, true, false, 'stop', 12, 10],
      [true, false, false, 'stop', 12, 10],
    ]);
    expect(seen[0]?.body).toMatchObject({
      model: 'm',
      stream: false,
      think: true,
      options: { num_predict: 256, num_ctx: 32_768 },
      messages: [
        { role: 'system', content: 'answer' },
        { role: 'user', content: 'p1' },
      ],
    });
    const body = seen[0]?.body as { format: { properties: Record<string, unknown> } };
    expect(Object.keys(body.format.properties).sort()).toEqual(['answer', 'score']);
  });

  it('records HTTP failures, odd replies and thrown errors without throwing', async () => {
    let n = 0;
    const { fetch } = fakeFetch({
      '/chat': () => {
        n += 1;
        if (n === 1) return new Response('busy', { status: 503 });
        if (n === 2) return json({ unexpected: true });
        throw new Error('socket hang up');
      },
    });
    const results = await probeOllamaFormat({
      baseUrl: 'http://mini:11434',
      model: 'm',
      schema,
      system: 's',
      prompts: ['a', 'b', 'c'],
      fetch,
    });
    expect(results.map((r) => [r.ok, r.error])).toEqual([
      [false, 'HTTP 503'],
      [false, 'unexpected reply shape'],
      [false, 'socket hang up'],
    ]);
  });
});

describe('describeOllamaModel', () => {
  it('reads the sampling parameters and the capabilities a model ships with', async () => {
    const { fetch, seen } = fakeFetch({
      '/show': () =>
        json({
          parameters: 'temperature                    0.15\n',
          capabilities: ['completion', 'tools'],
        }),
    });
    const facts = await describeOllamaModel({
      baseUrl: 'http://mini:11434',
      model: 'mistral-small3.2:24b',
      fetch,
    });
    expect(facts).toEqual({
      ok: true,
      value: {
        parameters: 'temperature                    0.15',
        capabilities: ['completion', 'tools'],
      },
    });
    expect(seen.map((s) => [s.method, s.body])).toEqual([
      ['POST', { model: 'mistral-small3.2:24b' }],
    ]);
  });

  it('gives no parameters for a model that ships none, and names a model that is not there', async () => {
    const none = await describeOllamaModel({
      baseUrl: 'http://mini:11434',
      model: 'granite4.1:30b',
      fetch: fakeFetch({ '/show': () => json({}) }).fetch,
    });
    expect(none).toEqual({ ok: true, value: { parameters: null, capabilities: [] } });
    const missing = await describeOllamaModel({
      baseUrl: 'http://mini:11434',
      model: 'nope',
      fetch: fakeFetch({}).fetch,
    });
    expect(!missing.ok && missing.error).toEqual({ kind: 'missing_model', model: 'nope' });
  });
});

describe('probeOllamaThinking', () => {
  it('asks once with thinking off and no format, and reports what came back', async () => {
    const { fetch, seen } = fakeFetch({
      '/chat': () =>
        json({
          message: { role: 'assistant', content: 'Twelve pens cost $8.' },
          eval_count: 40,
          eval_duration: 2_000_000_000,
        }),
    });
    const probe = await probeOllamaThinking({
      baseUrl: 'http://mini:11434',
      model: 'gemma4:31b',
      temperature: 1,
      fetch,
    });
    expect(probe.ok && probe.value).toMatchObject({
      thinkingChars: 0,
      textChars: 20,
      tokensPerSecond: 20,
    });
    expect(seen[0]?.body).toMatchObject({
      model: 'gemma4:31b',
      stream: false,
      think: false,
      options: { temperature: 1 },
    });
    expect(seen[0]?.body).not.toHaveProperty('format');
  });

  it('counts the thinking of a model that thought anyway', async () => {
    const { fetch } = fakeFetch({
      '/chat': () =>
        json({
          message: {
            content: '$8.',
            thinking: 'Three pens are $2, so twelve are four times that.',
          },
        }),
    });
    const probe = await probeOllamaThinking({ baseUrl: 'http://mini:11434', model: 'm', fetch });
    expect(probe.ok && probe.value.thinkingChars).toBe(49);
    expect(probe.ok && probe.value.tokensPerSecond).toBeNull();
  });

  it('says so when the server is down or answers something else', async () => {
    const down = await probeOllamaThinking({
      baseUrl: 'http://mini:11434',
      model: 'm',
      fetch: () => Promise.reject(new Error('ECONNREFUSED')),
    });
    expect(!down.ok && down.error.kind).toBe('unreachable');
    const odd = await probeOllamaThinking({
      baseUrl: 'http://mini:11434',
      model: 'm',
      fetch: fakeFetch({ '/chat': () => json({ nope: true }) }).fetch,
    });
    expect(!odd.ok && odd.error).toMatchObject({ kind: 'load_failed' });
  });
});

describe('unloading models', () => {
  it('lists what the server holds in memory', async () => {
    const { fetch, seen } = fakeFetch({
      '/ps': () =>
        json({ models: [{ name: 'qwen3.8:27b', size: 18_000_000_000 }, { name: 'gemma4:31b' }] }),
    });
    expect(await listLoadedOllamaModels({ baseUrl: 'http://mini:11434', fetch })).toEqual({
      ok: true,
      value: ['qwen3.8:27b', 'gemma4:31b'],
    });
    expect(seen.map((s) => [s.method, s.url])).toEqual([['GET', 'http://mini:11434/api/ps']]);
    const none = await listLoadedOllamaModels({
      baseUrl: 'http://mini:11434',
      fetch: fakeFetch({ '/ps': () => json({ models: [] }) }).fetch,
    });
    expect(none).toEqual({ ok: true, value: [] });
    const down = await listLoadedOllamaModels({
      baseUrl: 'http://mini:11434',
      fetch: () => Promise.reject(new Error('ECONNREFUSED')),
    });
    expect(!down.ok && down.error.kind).toBe('unreachable');
  });

  it('has the server let go of a model with one call that asks it to keep the model no longer', async () => {
    const { fetch, seen } = fakeFetch({
      '/generate': () => json({ done: true, done_reason: 'unload' }),
    });
    expect(
      await unloadOllamaModel({ baseUrl: 'http://mini:11434', model: 'qwen3.8:27b', fetch }),
    ).toEqual({
      ok: true,
      value: null,
    });
    expect(seen.map((s) => [s.method, s.body])).toEqual([
      ['POST', { model: 'qwen3.8:27b', keep_alive: 0 }],
    ]);
  });

  it('names a model the server does not have, and says when it cannot be reached', async () => {
    const missing = await unloadOllamaModel({
      baseUrl: 'http://mini:11434',
      model: 'nope',
      fetch: fakeFetch({}).fetch,
    });
    expect(!missing.ok && missing.error).toEqual({ kind: 'missing_model', model: 'nope' });
    const down = await unloadOllamaModel({
      baseUrl: 'http://mini:11434',
      model: 'm',
      fetch: () => Promise.reject(new Error('ECONNREFUSED')),
    });
    expect(!down.ok && down.error.kind).toBe('unreachable');
  });
});
