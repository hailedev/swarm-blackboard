import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Fetch } from '@team/providers';
import { afterEach, describe, expect, it } from 'vitest';

import type { EvalIo } from './cli';
import { ideasMain } from './ideas-cli';
import { fileIdeasStore } from './ideas-store';

// `pnpm eval:ideas --fake`, end to end (ADR-0022, ADR-0024): the stages on the rehearsal's
// own design with scripted models, then what the command refuses. What each piece does on its
// own is in the tests beside this one.

const ROSTER = fileURLToPath(new URL('../../agents.yaml', import.meta.url));
const PROBLEMS = fileURLToPath(new URL('../idea-problems', import.meta.url));
const PROMPTS = fileURLToPath(new URL('../prompts/ideas', import.meta.url));
const DESIGN = fileURLToPath(new URL('../measurements/idea-pools-rehearsal.yaml', import.meta.url));

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'swarm-ideas-cli-'));
  tempDirs.push(dir);
  return dir;
};

const args = (stage: string, out: string, ...rest: string[]): string[] => [
  stage,
  '--roster',
  ROSTER,
  '--problems-dir',
  PROBLEMS,
  '--prompts-dir',
  PROMPTS,
  '--db',
  ':memory:',
  '--out',
  out,
  '--label',
  'trial',
  ...rest,
];
const fake = (stage: string, out: string, ...rest: string[]): string[] =>
  args(stage, out, '--fake', ...rest);

const run = async (
  argv: string[],
  options: { fetch?: Fetch; env?: Record<string, string> } = {},
): Promise<{ code: number; text: string; lines: string[] }> => {
  const lines: string[] = [];
  const io: EvalIo = { write: (line) => lines.push(line) };
  const code = await ideasMain(
    argv,
    io,
    options.env ?? {},
    { nowMs: () => Date.parse('2026-12-15T02:00:00Z') },
    options.fetch === undefined ? {} : { fetch: options.fetch },
  );
  return { code, text: lines.join('\n'), lines };
};

describe('pnpm eval:ideas --fake', () => {
  it('runs the five stages on scripted models and leaves a report, resuming what is done', async () => {
    const out = await tempDir();
    const dir = join(out, '2026-12-15-trial');

    const generated = await run(fake('generate', out, '--design', DESIGN, '--max-cost', '5'));
    expect(generated.code).toBe(0);
    expect(generated.text).toContain('== Idea pools "trial": generate ==');
    expect(generated.text).toContain(
      '--fake: scripted models stand in for these; nothing is billed.',
    );
    // Five models, nine answers each, on the three development problems.
    expect(generated.text).toMatch(
      /Generate: 135 answers made, 0 already on disk, 0 failed, 0 not run/,
    );
    const store = fileIdeasStore(dir);
    const manifest = await store.readManifest();
    expect(manifest).toMatchObject({
      label: 'trial',
      fake: true,
      problemIds: ['day-old-bread', 'camera-trap-archive', 'choir-anniversary'],
      caps: { generateUsd: 5, pairsUsd: null, rateUsd: null, judgeUsd: null },
    });
    expect(manifest?.design.file.endsWith('idea-pools-rehearsal.yaml')).toBe(true);
    expect(Object.keys(manifest?.models ?? {})).toEqual([
      'qwen3.8-27b',
      'gemma4-31b',
      'mistral-small3.2-24b',
      'granite4.2-30b',
      'haiku-think',
      'rater',
      'embedder',
    ]);
    const draws = await store.listDraws();
    expect(draws.filter((d) => d.outcome === 'answered')).toHaveLength(135);
    // The scripted model comes back short now and then: those slots were drawn again.
    expect(draws.some((d) => d.outcome === 'void')).toBe(true);
    // The yardstick thinks, and has room for it on top; a local model has none.
    expect(draws.find((d) => d.alias === 'haiku-think')?.thinkingRoomTokens).toBe(8_000);
    expect(draws.find((d) => d.alias === 'gemma4-31b')?.thinkingRoomTokens).toBe(0);

    const again = await run(fake('generate', out, '--max-cost', '5'));
    expect(again.text).toMatch(/Generate: 0 answers made, 135 already on disk/);

    const embedded = await run(fake('embed', out));
    expect(embedded.code).toBe(0);
    expect(embedded.text).toContain('Embed: 3 problems embedded, 0 already on disk');
    expect((await store.readDistances('day-old-bread'))?.ideaIds).toHaveLength(480);

    const pairs = await run(fake('pairs', out, '--max-cost', '2', '--closest', '9000'));
    expect(pairs.code).toBe(0);
    expect(pairs.text).toContain('40 pairs each, spread over the 9000 closest of a problem');
    expect((await store.readPairBatch('day-old-bread'))?.closest).toBe(9_000);
    expect(pairs.text).toMatch(/Pairs: 3 batches made/);
    expect(pairs.text).toMatch(/Threshold: 0\.\d{4} from 120 pairs/);
    const threshold = await store.readThreshold();
    expect(threshold?.pairs).toBe(120);
    expect(threshold?.threshold).toBeGreaterThan(0);

    const some = await run(fake('rate', out, '--max-cost', '5', '--batches', '1'));
    expect(some.text).toMatch(/Rate: 1 batches made, 0 already on disk, 0 failed, \d+ not run/);
    const rated = await run(fake('rate', out, '--max-cost', '5'));
    expect(rated.code).toBe(0);
    expect(rated.text).toMatch(/Rate: \d+ batches made, 1 already on disk, 0 failed, 0 not run/);
    expect((await store.readManifest())?.caps).toEqual({
      generateUsd: 5,
      pairsUsd: 2,
      rateUsd: 5,
      judgeUsd: null,
    });

    const reported = await run(fake('report', out));
    expect(reported).toMatchObject({ code: 0 });
    const report = await readFile(join(dir, 'report.md'), 'utf8');
    expect(report).toContain('**Scripted models: nothing here is a result.**');
    expect(report).toContain('## The mechanical check of each local model');
    expect(report).toContain('as fitted in this folder: a rehearsal, not yet fixed');
    expect(report).toContain('## The verdict');
    expect(report).toContain('## The good ideas only the team had');
    const json = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as {
      scored: boolean;
      arms: unknown[];
    };
    expect(json.scored).toBe(true);
    expect(json.arms).toHaveLength(5 * 3 + 2);
    expect((await readdir(join(dir, 'blind'))).sort()).toEqual([
      'camera-trap-archive.md',
      'choir-anniversary.md',
      'day-old-bread.md',
      'key.md',
    ]);
  });

  it('has the pairs of good ideas judged by rules of their own, fixed once a problem is ready', async () => {
    const out = await tempDir();
    const dir = join(out, '2026-12-15-trial');
    const rules = join(out, 'same-idea.yaml');
    const rulesText = [
      'judge: opus',
      'edge: 0.5',
      'batchSize: 40',
      'repeat: 30',
      'maxOutputTokens: 600',
      'thinkingRoomTokens: 4000',
      '',
    ].join('\n');
    await writeFile(rules, rulesText, 'utf8');
    const one = ['--problems', 'day-old-bread'];
    expect((await run(fake('generate', out, '--design', DESIGN, '--max-cost', '5'))).code).toBe(0);
    expect((await run(fake('embed', out))).code).toBe(0);
    const store = fileIdeasStore(dir);

    // Without its rules there is nothing to go by.
    const unruled = await run(fake('judge', out, '--max-cost', '5'));
    expect(unruled.code).toBe(2);
    expect(unruled.text).toContain('judging the pairs needs its rules: give the file with --rules');
    expect((await run(fake('rate', out, '--rules', rules))).text).toContain(
      '--rules goes with judge',
    );

    // Before the ideas are rated: what lies under the edge, and nothing to judge yet.
    const early = await run(fake('judge', out, '--rules', rules, '--max-cost', '5'));
    expect(early.code).toBe(0);
    expect(early.text).toContain('== Idea pools "trial": judge ==');
    expect(early.text).toMatch(
      /rules\s+.*same-idea\.yaml \([0-9a-f]{8}\): judge opus; edge 0\.5; 40 pairs to a call; 10 pairs a problem judged twice/,
    );
    expect(early.text).toMatch(
      /not every idea is rated yet: \d+ pairs lie under the edge, good or not/,
    );
    expect(early.text).toMatch(
      /Left alone: day-old-bread \(\d+ ideas not rated yet: run rate first\)/,
    );
    expect(early.text).toContain('Judge: 0 batches made');
    // Nothing was made under the rules: they are not fixed yet.
    expect((await store.readManifest())?.sameIdea).toBeNull();

    expect((await run(fake('rate', out, '--max-cost', '5', ...one))).code).toBe(0);
    const dry = await run(fake('judge', out, '--rules', rules, '--dry-run'));
    expect(dry.text).toMatch(
      /day-old-bread: \d+ pairs under the edge \(same-answer \d+, same-model \d+, two-models \d+\); \d+ between two good ideas/,
    );
    expect(dry.text).toContain('Dry run: nothing judged, nothing spent.');
    expect((await store.readManifest())?.sameIdea).toBeNull();

    const some = await run(
      fake('judge', out, '--rules', rules, '--max-cost', '5', '--batches', '1'),
    );
    expect(some.code).toBe(0);
    expect(some.text).toMatch(/Judge: 1 batches made, 0 already on disk, 0 failed, \d+ not run/);
    expect(some.text).toMatch(/Pairs judged now: \d+/);
    const manifest = await store.readManifest();
    expect(manifest?.sameIdea).toMatchObject({ judge: 'opus', edge: 0.5, repeat: 30 });
    expect(manifest?.sameIdea?.file.endsWith('same-idea.yaml')).toBe(true);
    expect(manifest?.caps.judgeUsd).toBe(5);

    // The rules are in the manifest now: the file need not be named again, and cannot be another.
    const other = join(out, 'other-rules.yaml');
    await writeFile(other, rulesText.replace('edge: 0.5', 'edge: 0.4'), 'utf8');
    const changed = await run(fake('judge', out, '--rules', other, '--max-cost', '5'));
    expect(changed.code).toBe(2);
    expect(changed.text).toContain('that cannot be changed (leave --rules out)');
    const rest = await run(fake('judge', out, '--max-cost', '5'));
    expect(rest.code).toBe(0);
    expect(rest.text).toMatch(/Judge: \d+ batches made, 1 already on disk, 0 failed, 0 not run/);
    // The other two problems are not rated: they wait.
    expect(rest.text).toMatch(/Left alone: camera-trap-archive \(\d+ ideas not rated yet/);

    const plan = await store.readJudgePlan('day-old-bread');
    const first = (plan?.batches ?? []).filter((b) => !b.repeat).flatMap((b) => b.pairs);
    expect(first.length).toBeGreaterThan(0);
    expect(first.every((pair) => pair.distance < 0.5)).toBe(true);
    expect(
      (plan?.batches ?? []).filter((b) => b.repeat).reduce((n, b) => n + b.pairs.length, 0),
    ).toBe(Math.min(10, first.length));
    expect((await store.listJudgedBatches()).every((b) => b.outcome === 'judged')).toBe(true);

    const report = await readFile(join(dir, 'report.md'), 'utf8');
    expect(report).toContain('## The same idea: what the judge said');
    expect(report).toContain('**the judging is not complete**');
    expect(report).toContain('Distinct ideas (by distance)');
    const json = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as {
      same: { complete: boolean; problems: { problemId: string; pending: number }[] };
    };
    expect(json.same.complete).toBe(false);
    expect(json.same.problems.find((p) => p.problemId === 'day-old-bread')?.pending).toBe(0);
  });

  it('works on some models and some problems when told to, and says what a stage would do', async () => {
    const out = await tempDir();
    const dry = await run(fake('generate', out, '--design', DESIGN, '--dry-run'));
    expect(dry.code).toBe(0);
    expect(dry.text).toContain('haiku-think 27 of 27 answers');
    expect(dry.text).toContain('Dry run: nothing made, nothing spent.');
    await expect(readdir(out)).resolves.toEqual([]);

    const one = await run(
      fake(
        'generate',
        out,
        '--design',
        DESIGN,
        '--only',
        'gemma4-31b',
        '--problems',
        'choir-anniversary',
      ),
    );
    expect(one.text).toContain('problems      1 of 3: choir-anniversary');
    expect(one.text).toMatch(/Generate: 9 answers made/);
    const draws = await fileIdeasStore(join(out, '2026-12-15-trial')).listDraws();
    expect(new Set(draws.map((d) => `${d.alias} ${d.problemId}`))).toEqual(
      new Set(['gemma4-31b choir-anniversary']),
    );
    // Rating waits for the answers that are still to be drawn.
    await run(fake('embed', out));
    const early = await run(fake('rate', out));
    expect(early.text).toContain('choir-anniversary: left alone (36 answers still to draw)');
    expect(early.text).toContain(
      'Left alone, with answers still to draw: day-old-bread, camera-trap-archive, choir-anniversary',
    );
    expect(early.text).toMatch(/Rate: 0 batches made/);
  });

  it('refuses what it cannot do, and says why', async () => {
    const out = await tempDir();
    expect((await run(['explode'])).text).toContain(
      'say what to do: generate, embed, pairs, rate, judge, report',
    );
    expect((await run(['generate'])).text).toContain('--label is required');
    expect((await run(fake('generate', out))).text).toContain('a new measurement needs --design');
    expect((await run(fake('rate', out))).text).toContain('no measurement labelled "trial"');
    expect((await run(fake('generate', out, '--design', join(out, 'none.yaml')))).text).toContain(
      'cannot read the design file',
    );
    expect((await run(fake('generate', out, '--design', DESIGN, '--only', 'opus'))).text).toContain(
      '--only names opus, not among the models of this measurement',
    );
    expect((await run(['generate', '--help'])).code).toBe(0);

    expect(
      (await run(fake('generate', out, '--design', DESIGN, '--problems', 'day-old-bread'))).code,
    ).toBe(0);
    // Made with scripted models: not continued with real ones.
    const real = await run(args('embed', out));
    expect(real.code).toBe(2);
    expect(real.text).toContain('was made with --fake; this invocation has not');
    // Its problems are the development set: a held-out one is not of it.
    expect((await run(fake('embed', out, '--problems', 'on-call-load'))).text).toContain(
      'not problems of this measurement: on-call-load',
    );
    expect((await run(fake('embed', out, '--only', 'gemma4-31b'))).text).toContain(
      '--only goes with generate',
    );
    expect((await run(fake('rate', out, '--closest', '9000'))).text).toContain(
      '--closest goes with pairs, and must be at least 1',
    );
    expect((await run(fake('rate', out, '--batches', '0'))).text).toContain(
      '--batches must be at least 1',
    );

    // Another design for the same label is refused.
    const other = join(out, 'other.yaml');
    await writeFile(
      other,
      (await readFile(DESIGN, 'utf8')).replace('seed: 20261215', 'seed: 1'),
      'utf8',
    );
    const changed = await run(fake('generate', out, '--design', other));
    expect(changed.code).toBe(2);
    expect(changed.text).toContain(
      'that cannot be changed (leave --design out, or use another label)',
    );

    // So are other prompts than the measurement was made with.
    const prompts = join(out, 'prompts');
    await mkdir(prompts);
    for (const name of await readdir(PROMPTS))
      await copyFile(join(PROMPTS, name), join(prompts, name));
    await writeFile(
      join(prompts, 'rater.md'),
      (await readFile(join(PROMPTS, 'rater.md'), 'utf8')).replace('version: 2', 'version: 3'),
      'utf8',
    );
    const reworded = await run([
      ...fake('rate', out).filter((arg) => arg !== PROMPTS && arg !== '--prompts-dir'),
      '--prompts-dir',
      prompts,
    ]);
    expect(reworded.code).toBe(2);
    expect(reworded.text).toContain('was made with other prompts');
    expect(reworded.text).toContain('rater.md is version 3');
  });

  it('refuses a team member that thinks, by the roster alone', async () => {
    const out = await tempDir();
    const design = join(out, 'thinking.yaml');
    await writeFile(
      design,
      (await readFile(DESIGN, 'utf8')).replace('granite4.2-30b]', 'local-think]'),
      'utf8',
    );
    const refused = await run(fake('generate', out, '--design', design));
    expect(refused.code).toBe(2);
    expect(refused.text).toContain('`local-think` must be a local model that does not think');
  });
});

describe('a paid stage', () => {
  it('is not started without a yes, nor when the month cannot absorb its cap', async () => {
    const out = await tempDir();
    // Only the yardstick: no local model is asked anything, and no call is made.
    const unconfirmed = await run(
      args('generate', out, '--design', DESIGN, '--only', 'haiku-think'),
    );
    expect(unconfirmed.code).toBe(2);
    expect(unconfirmed.text).toContain(
      'Refusing to start a paid stage without confirmation: pass --yes.',
    );
    const tooMuch = await run(
      args(
        'generate',
        out,
        '--design',
        DESIGN,
        '--only',
        'haiku-think',
        '--yes',
        '--max-cost',
        '6',
      ),
      { env: { MONTHLY_BUDGET_USD: '5' } },
    );
    expect(tooMuch.code).toBe(2);
    expect(tooMuch.text).toContain(
      'Refusing: this month has $5.0000 left of $5.00, less than the $6.0000 the stage cap still allows; pass --max-cost 5.00 or lower.',
    );
    await expect(readdir(out)).resolves.toEqual([]);
  });
});

describe('the Ollama server', () => {
  /** A server that has pulled these tags; `thinks` are the ones that think whatever they are told. */
  const server = (tags: string[], thinks: string[] = []) => {
    const asked: string[] = [];
    const fetch: Fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = url.slice(url.indexOf('/api'));
      const body =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as { model?: string }) : {};
      asked.push(`${path} ${body.model ?? ''}`.trim());
      const reply = (value: unknown, status = 200): Promise<Response> =>
        Promise.resolve(
          new Response(JSON.stringify(value), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        );
      if (path === '/api/version') return reply({ version: '0.40.22' });
      // What it holds in memory, and the call that has it let go of a model.
      if (path === '/api/ps')
        return reply({ models: [{ name: 'qwen3.8:27b' }, { name: 'llama3.3:70b' }] });
      if (path === '/api/generate') return reply({ done: true, done_reason: 'unload' });
      if (path === '/api/tags') {
        return reply({
          models: tags.map((name, i) => ({
            name,
            digest: `digest${String(i)}`.padEnd(12, '0'),
            size: 19_000_000_000,
            details: { quantization_level: 'Q4_K_M', format: 'gguf' },
          })),
        });
      }
      if (path === '/api/show') {
        return reply({
          parameters: 'temperature                    0.15',
          capabilities: ['completion'],
        });
      }
      if (path === '/api/chat') {
        return reply({
          message: {
            content: 'Twelve pens cost $8.',
            ...(thinks.includes(body.model ?? '')
              ? { thinking: 'Three for two dollars, so…' }
              : {}),
          },
          eval_count: 30,
          eval_duration: 1_500_000_000,
        });
      }
      if (path === '/api/embed') {
        const input = (
          JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { input: string[] }
        ).input;
        return reply({ embeddings: input.map((text) => [text.length % 7, text.length % 5, 1]) });
      }
      return reply({}, 404);
    };
    return { fetch, asked };
  };

  it('is asked what it has before a local model is called: one it does not list is left out', async () => {
    const out = await tempDir();
    const { fetch, asked } = server(
      ['qwen3.8:27b', 'gemma4:31b', 'mistral-small3.2:24b'],
      ['gemma4:31b'],
    );
    const generated = await run(
      fake('generate', out, '--design', DESIGN, '--problems', 'day-old-bread', '--max-cost', '5'),
      { fetch },
    );
    expect(generated.code).toBe(0);
    expect(generated.text).toContain('ollama        0.40.22; qwen3.8-27b digest000000');
    expect(generated.text).toContain('granite4.2-30b NOT LISTED');
    expect(generated.text).toContain(
      'left out      granite4.2-30b: the server does not list its model, and nothing is pulled',
    );
    // Each model that is there is loaded by one short call with thinking off: one that
    // thinks all the same is left out.
    expect(generated.text).toContain('qwen3.8-27b: loaded in');
    expect(generated.text).toContain('20.0 tokens a second; no thinking with thinking off');
    expect(generated.text).toContain(
      'gemma4-31b: left out of this invocation (it thinks when told not to, and the local models do not think)',
    );
    expect(generated.text).toMatch(
      /Generate: 27 answers made, 0 already on disk, 0 failed, 9 not run/,
    );
    expect(asked.filter((line) => line.startsWith('/api/chat'))).toEqual([
      '/api/chat qwen3.8:27b',
      '/api/chat gemma4:31b',
      '/api/chat mistral-small3.2:24b',
    ]);
    // The models run one at a time: before each is loaded, the server lets go of every
    // other model it holds, its own aside.
    expect(asked.filter((line) => line.startsWith('/api/generate'))).toEqual([
      '/api/generate llama3.3:70b',
      '/api/generate qwen3.8:27b',
      '/api/generate llama3.3:70b',
      '/api/generate qwen3.8:27b',
      '/api/generate llama3.3:70b',
    ]);
    expect(generated.text).toContain('gemma4-31b: qwen3.8:27b unloaded first');
    // Nothing is ever pulled.
    expect(asked.some((line) => line.startsWith('/api/pull'))).toBe(false);

    const manifest = await fileIdeasStore(join(out, '2026-12-15-trial')).readManifest();
    expect(manifest?.ollama).toHaveLength(1);
    expect(manifest?.ollama[0]).toMatchObject({
      version: '0.40.22',
      missing: [{ alias: 'granite4.2-30b', model: 'granite4.2:30b' }],
    });
    expect(manifest?.ollama[0]?.models['gemma4-31b']).toMatchObject({
      model: 'gemma4:31b',
      format: 'gguf',
    });
    expect(manifest?.shipped['mistral-small3.2-24b']).toEqual({
      parameters: 'temperature                    0.15',
      capabilities: ['completion'],
    });
    expect(manifest?.probes['gemma4-31b']).toMatchObject({
      thinkingChars: 26,
      tokensPerSecond: 20,
    });
    expect(manifest?.probes['qwen3.8-27b']?.thinkingChars).toBe(0);
    const report = await readFile(join(out, '2026-12-15-trial', 'report.md'), 'utf8');
    expect(report).toContain('`mistral-small3.2-24b` ships with: temperature 0.15.');
    expect(report).toContain('it thought (26 characters) when told not to');
  });

  it('embeds through the server when it lists the embedding model, and says so when it does not', async () => {
    const out = await tempDir();
    await run(
      fake(
        'generate',
        out,
        '--design',
        DESIGN,
        '--only',
        'haiku-think',
        '--problems',
        'day-old-bread',
      ),
    );
    const without = await run(fake('embed', out), { fetch: server(['qwen3.8:27b']).fetch });
    expect(without.code).toBe(2);
    expect(without.text).toContain(
      'the Ollama server does not list the embedding model "mxbai-embed-large", and nothing is pulled',
    );
    const { fetch, asked } = server(['mxbai-embed-large:latest']);
    const embedded = await run(fake('embed', out), { fetch });
    expect(embedded.code).toBe(0);
    expect(embedded.text).toContain('mxbai-embed-large:latest digest000000');
    expect(asked.filter((line) => line.startsWith('/api/embed'))).toEqual([
      '/api/embed mxbai-embed-large',
      '/api/embed mxbai-embed-large',
    ]);
    const distances = await fileIdeasStore(join(out, '2026-12-15-trial')).readDistances(
      'day-old-bread',
    );
    expect(distances).toMatchObject({
      embedder: { model: 'mxbai-embed-large', digest: 'digest000000' },
      dimensions: 3,
    });
    expect(distances?.ideaIds).toHaveLength(96);
  });
});
