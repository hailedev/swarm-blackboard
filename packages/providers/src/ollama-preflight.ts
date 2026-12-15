import { err, ok, type Result } from '@team/core';
import { z, type ZodType } from 'zod';

import { ollamaApiUrl } from './ollama';

// Checks a host runs before spending anything against an Ollama server: is it reachable,
// are the tags pulled, and is each model loaded so the first real call does not pay the
// cold load. Also the raw `format` probe the local-model trial uses. Everything that
// talks to a model lives in this package (CLAUDE.md architecture rule 6).

export type Fetch = typeof globalThis.fetch;

export interface OllamaPreflightOptions {
  baseUrl: string;
  models: readonly string[];
  fetch?: Fetch;
  /** For the version and show calls. */
  timeoutMs?: number;
  /** For the warm-up load of each model. */
  loadTimeoutMs?: number;
  /** How long Ollama keeps a warmed model resident. */
  keepAlive?: string;
  /** Skip the warm-up (the trial warms models itself in its own order). */
  warm?: boolean;
}

export type OllamaPreflightError =
  | { kind: 'unreachable'; baseUrl: string; message: string }
  | { kind: 'missing_model'; model: string }
  | { kind: 'load_failed'; model: string; message: string };

export interface OllamaPreflightReport {
  version: string;
  models: readonly string[];
}

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : 'unknown error';

const post = async (
  fetchFn: Fetch,
  url: string,
  body: unknown,
  timeoutMs: number,
): Promise<Response> =>
  fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

export const preflightOllama = async (
  options: OllamaPreflightOptions,
): Promise<Result<OllamaPreflightReport, OllamaPreflightError>> => {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const api = ollamaApiUrl(options.baseUrl);
  const timeoutMs = options.timeoutMs ?? 5_000;
  const models = [...new Set(options.models)];

  let version: string;
  try {
    const response = await fetchFn(`${api}/version`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      return err({
        kind: 'unreachable',
        baseUrl: options.baseUrl,
        message: `HTTP ${String(response.status)}`,
      });
    }
    const parsed = z.object({ version: z.string() }).safeParse(await response.json());
    version = parsed.success ? parsed.data.version : 'unknown';
  } catch (cause) {
    return err({ kind: 'unreachable', baseUrl: options.baseUrl, message: messageOf(cause) });
  }

  for (const model of models) {
    try {
      const shown = await post(fetchFn, `${api}/show`, { model }, timeoutMs);
      if (shown.status === 404) return err({ kind: 'missing_model', model });
      if (!shown.ok) {
        return err({ kind: 'load_failed', model, message: `show: HTTP ${String(shown.status)}` });
      }
    } catch (cause) {
      return err({ kind: 'unreachable', baseUrl: options.baseUrl, message: messageOf(cause) });
    }
  }

  if (options.warm ?? true) {
    for (const model of models) {
      try {
        // A generate call without a prompt loads the model and returns at once.
        const loaded = await post(
          fetchFn,
          `${api}/generate`,
          { model, keep_alive: options.keepAlive ?? '15m' },
          options.loadTimeoutMs ?? 180_000,
        );
        if (!loaded.ok) {
          return err({ kind: 'load_failed', model, message: `HTTP ${String(loaded.status)}` });
        }
      } catch (cause) {
        return err({ kind: 'load_failed', model, message: messageOf(cause) });
      }
    }
  }
  return ok({ version, models });
};

/** One model the server has pulled, as `/api/tags` lists it. */
export interface OllamaInstalledModel {
  /** The tag a call names it by, e.g. `qwen3.6:35b-mlx`. */
  name: string;
  /** What the tag points at: the same tag with another digest is another model. */
  digest: string;
  sizeBytes: number | null;
  parameterSize: string | null;
  quantization: string | null;
  format: string | null;
  modifiedAt: string | null;
}

export interface OllamaListing {
  version: string;
  models: OllamaInstalledModel[];
}

const TagsReplySchema = z.object({
  models: z.array(
    z.object({
      name: z.string().min(1),
      digest: z.string().min(1),
      size: z.number().nonnegative().optional(),
      modified_at: z.string().optional(),
      details: z
        .object({
          parameter_size: z.string().optional(),
          quantization_level: z.string().optional(),
          format: z.string().optional(),
        })
        .optional(),
    }),
  ),
});

/**
 * What the server runs and what it has pulled: its version and every tag with its digest
 * (ADR-0020). Read-only: two GETs, and nothing is ever pulled. A measurement records this
 * beside its answers, so a later shift in a local model's scores can be traced to a new
 * server or a new build behind the same tag.
 */
export const listOllamaModels = async (options: {
  baseUrl: string;
  fetch?: Fetch;
  timeoutMs?: number;
}): Promise<Result<OllamaListing, OllamaPreflightError>> => {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const api = ollamaApiUrl(options.baseUrl);
  const timeoutMs = options.timeoutMs ?? 5_000;
  const unreachable = (message: string): Result<OllamaListing, OllamaPreflightError> =>
    err({ kind: 'unreachable', baseUrl: options.baseUrl, message });
  try {
    const versionReply = await fetchFn(`${api}/version`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!versionReply.ok) return unreachable(`version: HTTP ${String(versionReply.status)}`);
    const version = z.object({ version: z.string() }).safeParse(await versionReply.json());
    const tagsReply = await fetchFn(`${api}/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!tagsReply.ok) return unreachable(`tags: HTTP ${String(tagsReply.status)}`);
    const tags = TagsReplySchema.safeParse(await tagsReply.json());
    if (!tags.success) return unreachable('tags: a reply this code cannot read');
    return ok({
      version: version.success ? version.data.version : 'unknown',
      models: tags.data.models.map((model) => ({
        name: model.name,
        digest: model.digest,
        sizeBytes: model.size ?? null,
        parameterSize: model.details?.parameter_size ?? null,
        quantization: model.details?.quantization_level ?? null,
        format: model.details?.format ?? null,
        modifiedAt: model.modified_at ?? null,
      })),
    });
  } catch (cause) {
    return unreachable(messageOf(cause));
  }
};

/** What a pulled model ships with, as `/api/show` gives it. */
export interface OllamaModelFacts {
  /** The Modelfile's sampling parameters, one `name value` a line; null when it sets none. */
  parameters: string | null;
  capabilities: string[];
}

const ShowReplySchema = z.object({
  parameters: z.string().optional(),
  capabilities: z.array(z.string()).optional(),
});

/**
 * The sampling parameters and the capabilities a model ships with (ADR-0022). Read-only:
 * one `/api/show`. A measurement that overrides one of them records the rest as they are.
 */
export const describeOllamaModel = async (options: {
  baseUrl: string;
  model: string;
  fetch?: Fetch;
  timeoutMs?: number;
}): Promise<Result<OllamaModelFacts, OllamaPreflightError>> => {
  const fetchFn = options.fetch ?? globalThis.fetch;
  try {
    const shown = await post(
      fetchFn,
      `${ollamaApiUrl(options.baseUrl)}/show`,
      { model: options.model },
      options.timeoutMs ?? 5_000,
    );
    if (shown.status === 404) return err({ kind: 'missing_model', model: options.model });
    if (!shown.ok) {
      return err({
        kind: 'load_failed',
        model: options.model,
        message: `show: HTTP ${String(shown.status)}`,
      });
    }
    const parsed = ShowReplySchema.safeParse(await shown.json());
    const parameters = parsed.success ? (parsed.data.parameters?.trim() ?? '') : '';
    return ok({
      parameters: parameters === '' ? null : parameters,
      capabilities: parsed.success ? (parsed.data.capabilities ?? []) : [],
    });
  } catch (cause) {
    return err({ kind: 'unreachable', baseUrl: options.baseUrl, message: messageOf(cause) });
  }
};

/** What one short call with `think: false` shows of a local model. */
export interface OllamaThinkingProbe {
  /** Characters of thinking the reply carried: 0 for a model that did as it was told. */
  thinkingChars: number;
  /** Characters of the answer itself. */
  textChars: number;
  /** Output tokens a second while generating; null when the server gave no timing. */
  tokensPerSecond: number | null;
  latencyMs: number;
}

const ProbeReplySchema = z.object({
  message: z.object({ content: z.string(), thinking: z.string().optional() }),
  eval_count: z.number().optional(),
  eval_duration: z.number().optional(),
});

export const THINKING_PROBE_PROMPT =
  'A shop sells pens at 3 for $2. In two or three sentences, say what 12 pens cost and how you worked it out.';

/**
 * Does the model think when told not to (ADR-0022)? One call to `/api/chat` with
 * `think: false` and no `format`, so nothing but the model decides what comes back; a
 * reply that carries a `thinking` field thought anyway. It also loads the model and gives
 * its speed.
 */
export const probeOllamaThinking = async (options: {
  baseUrl: string;
  model: string;
  temperature?: number;
  fetch?: Fetch;
  timeoutMs?: number;
  now?: () => number;
}): Promise<Result<OllamaThinkingProbe, OllamaPreflightError>> => {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const startedMs = now();
  try {
    const reply = await post(
      fetchFn,
      `${ollamaApiUrl(options.baseUrl)}/chat`,
      {
        model: options.model,
        messages: [{ role: 'user', content: THINKING_PROBE_PROMPT }],
        stream: false,
        think: false,
        options: {
          num_predict: 1_024,
          ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
        },
      },
      options.timeoutMs ?? 600_000,
    );
    if (reply.status === 404) return err({ kind: 'missing_model', model: options.model });
    if (!reply.ok) {
      return err({
        kind: 'load_failed',
        model: options.model,
        message: `chat: HTTP ${String(reply.status)}`,
      });
    }
    const parsed = ProbeReplySchema.safeParse(await reply.json());
    if (!parsed.success) {
      return err({
        kind: 'load_failed',
        model: options.model,
        message: 'chat: a reply this code cannot read',
      });
    }
    const { message, eval_count: count, eval_duration: duration } = parsed.data;
    return ok({
      thinkingChars: (message.thinking ?? '').trim().length,
      textChars: message.content.trim().length,
      tokensPerSecond:
        count === undefined || duration === undefined || duration <= 0
          ? null
          : count / (duration / 1e9),
      latencyMs: Math.max(0, now() - startedMs),
    });
  } catch (cause) {
    return err({ kind: 'unreachable', baseUrl: options.baseUrl, message: messageOf(cause) });
  }
};

/** What the server holds in memory: the tags of the models it has loaded. */
export const listLoadedOllamaModels = async (options: {
  baseUrl: string;
  fetch?: Fetch;
  timeoutMs?: number;
}): Promise<Result<string[], OllamaPreflightError>> => {
  const fetchFn = options.fetch ?? globalThis.fetch;
  try {
    const reply = await fetchFn(`${ollamaApiUrl(options.baseUrl)}/ps`, {
      signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
    });
    if (!reply.ok) {
      return err({
        kind: 'unreachable',
        baseUrl: options.baseUrl,
        message: `ps: HTTP ${String(reply.status)}`,
      });
    }
    const parsed = z
      .object({ models: z.array(z.object({ name: z.string().min(1) })) })
      .safeParse(await reply.json());
    return ok(parsed.success ? parsed.data.models.map((model) => model.name) : []);
  } catch (cause) {
    return err({ kind: 'unreachable', baseUrl: options.baseUrl, message: messageOf(cause) });
  }
};

/**
 * Has the server let go of a model it holds in memory (ADR-0022: the models of a team run
 * one at a time). A generate call with no prompt and `keep_alive: 0` unloads it and returns
 * at once; a model that was not loaded is left as it was. Ollama keeps a model for five
 * minutes after its last call, and its MLX runner fails outright, for want of memory, when
 * it is asked to load beside models that are still there.
 */
export const unloadOllamaModel = async (options: {
  baseUrl: string;
  model: string;
  fetch?: Fetch;
  timeoutMs?: number;
}): Promise<Result<null, OllamaPreflightError>> => {
  const fetchFn = options.fetch ?? globalThis.fetch;
  try {
    const reply = await post(
      fetchFn,
      `${ollamaApiUrl(options.baseUrl)}/generate`,
      { model: options.model, keep_alive: 0 },
      options.timeoutMs ?? 30_000,
    );
    if (reply.status === 404) return err({ kind: 'missing_model', model: options.model });
    if (!reply.ok) {
      return err({
        kind: 'load_failed',
        model: options.model,
        message: `unload: HTTP ${String(reply.status)}`,
      });
    }
    return ok(null);
  } catch (cause) {
    return err({ kind: 'unreachable', baseUrl: options.baseUrl, message: messageOf(cause) });
  }
};

export const describeOllamaPreflightError = (error: OllamaPreflightError): string => {
  switch (error.kind) {
    case 'unreachable':
      return `Ollama is unreachable at ${error.baseUrl} (${error.message}); is the server awake and OLLAMA_BASE_URL right?`;
    case 'missing_model':
      return `Ollama has no model "${error.model}"; pull it or change the alias in agents.yaml`;
    case 'load_failed':
      return `Ollama could not load "${error.model}": ${error.message}`;
  }
};

// A probe tight enough that an unconstrained model would stray (an enum, a bounded
// integer, a bounded array) and free of ids, so a hallucinated UUID cannot muddy it.
// Shared by the contract test and the local-model trial.
export const FORMAT_PROBE = {
  schema: z.object({
    verdict: z.enum(['yes', 'no', 'unclear']),
    score: z.int().min(1).max(5),
    reasons: z.array(z.string().min(1)).min(1).max(3),
  }),
  system:
    'Judge the statement. Reply with JSON only: verdict (yes, no or unclear), score (1 to 5) and one to three short reasons.',
  prompts: [
    'Statement: a pnpm workspace shares one lockfile across its packages.',
    'Statement: TypeScript compiles directly to machine code.',
    'Statement: remote build caching always keeps CI under ten minutes.',
  ],
} as const;

// Can a local model put a line break inside a JSON string under `format`? The same
// two-paragraph request asked for as one string and as an array of paragraphs (ADR-0008,
// third amendment; `pnpm trial:local --probe paragraphs`).
export const PARAGRAPH_PROBE = {
  text: {
    schema: z.object({ text: z.string().min(1) }),
    system: [
      'You write short explanations for a general reader. Reply with JSON only, matching the',
      'schema: an object with one field, `text`. The text must be exactly two paragraphs',
      'separated by a blank line, that is two newline characters inside the JSON string.',
      'Each paragraph is two or three sentences. No headings, no lists.',
    ].join(' '),
  },
  paragraphs: {
    schema: z.object({ paragraphs: z.array(z.string().min(1)).min(2).max(2) }),
    system: [
      'You write short explanations for a general reader. Reply with JSON only, matching the',
      'schema: an object with one field, `paragraphs`, an array of exactly two strings, one',
      'per paragraph. Each paragraph is two or three sentences. No headings, no lists.',
    ].join(' '),
  },
  prompts: [
    'Explain why a software team might move its repositories into one monorepo.',
    'Explain what a rate limiter does for a public API and how it can go wrong.',
    'Explain how a public library could run a six-week reading programme for teenagers.',
  ],
} as const;

export interface OllamaFormatProbeOptions {
  baseUrl: string;
  model: string;
  /** The output schema, sent as JSON schema in `format` and used to validate the reply. */
  schema: ZodType;
  system: string;
  prompts: readonly string[];
  think?: boolean;
  numCtx?: number;
  numPredict?: number;
  fetch?: Fetch;
  timeoutMs?: number;
  now?: () => number;
}

export interface OllamaFormatProbeResult {
  prompt: string;
  /** The HTTP call succeeded. */
  ok: boolean;
  /** The reply parsed as JSON. */
  json: boolean;
  /** The parsed reply satisfied the schema: `format` was honoured. */
  valid: boolean;
  doneReason: string | null;
  text: string;
  promptEvalCount: number | null;
  evalCount: number | null;
  latencyMs: number;
  error: string | null;
}

const ChatReplySchema = z.object({
  message: z.object({ content: z.string() }),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
});

/** Calls /api/chat directly with the schema as `format`, once per prompt. */
export const probeOllamaFormat = async (
  options: OllamaFormatProbeOptions,
): Promise<OllamaFormatProbeResult[]> => {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const format = z.toJSONSchema(options.schema);
  const results: OllamaFormatProbeResult[] = [];
  for (const prompt of options.prompts) {
    const startedMs = now();
    const base = { prompt, latencyMs: 0, promptEvalCount: null, evalCount: null, doneReason: null };
    try {
      const response = await post(
        fetchFn,
        `${ollamaApiUrl(options.baseUrl)}/chat`,
        {
          model: options.model,
          messages: [
            { role: 'system', content: options.system },
            { role: 'user', content: prompt },
          ],
          stream: false,
          format,
          think: options.think ?? false,
          options: {
            num_ctx: options.numCtx ?? 32_768,
            num_predict: options.numPredict ?? 4_096,
          },
        },
        options.timeoutMs ?? 300_000,
      );
      const latencyMs = Math.max(0, now() - startedMs);
      if (!response.ok) {
        results.push({
          ...base,
          latencyMs,
          ok: false,
          json: false,
          valid: false,
          text: '',
          error: `HTTP ${String(response.status)}`,
        });
        continue;
      }
      const reply = ChatReplySchema.safeParse(await response.json());
      if (!reply.success) {
        results.push({
          ...base,
          latencyMs,
          ok: false,
          json: false,
          valid: false,
          text: '',
          error: 'unexpected reply shape',
        });
        continue;
      }
      const text = reply.data.message.content;
      let parsed: unknown;
      let json = true;
      try {
        parsed = JSON.parse(text);
      } catch {
        json = false;
      }
      const valid = json && options.schema.safeParse(parsed).success;
      results.push({
        prompt,
        ok: true,
        json,
        valid,
        doneReason: reply.data.done_reason ?? null,
        text,
        promptEvalCount: reply.data.prompt_eval_count ?? null,
        evalCount: reply.data.eval_count ?? null,
        latencyMs,
        error: null,
      });
    } catch (cause) {
      results.push({
        ...base,
        latencyMs: Math.max(0, now() - startedMs),
        ok: false,
        json: false,
        valid: false,
        text: '',
        error: messageOf(cause),
      });
    }
  }
  return results;
};
