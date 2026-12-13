import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Fetch } from '@team/providers';
import { afterEach, describe, expect, it } from 'vitest';

import type { EvalIo } from './cli';
import { measureMain } from './measure-cli';
import { armRef, fileMeasureStore } from './measure-store';

// `pnpm eval:measure --fake` with a design file, end to end (ADR-0020): two scripted
// measurements to stand beside, then the follow-up's own stages and its report. What each
// piece does on its own is in followup.test.ts.

const ROSTER = fileURLToPath(new URL('../../agents.yaml', import.meta.url));
const PROBLEMS = fileURLToPath(new URL('../problems', import.meta.url));
const PROMPTS = fileURLToPath(new URL('../prompts', import.meta.url));
const DESIGN = fileURLToPath(new URL('../measurements/followup.yaml', import.meta.url));

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'swarm-followup-'));
  tempDirs.push(dir);
  return dir;
};

const args = (stage: string, out: string, label: string, ...rest: string[]): string[] => [
  stage,
  '--fake',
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
  label,
  ...rest,
];
const TWO = ['--problems', 'api-rate-limiting,oidc-migration'];

/** An Ollama server that has pulled these tags, and counts how often it is asked. */
const server = (tags: string[]) => {
  const asked: string[] = [];
  const fetch: Fetch = (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    asked.push(url.slice(url.indexOf('/api')));
    const body = url.endsWith('/version')
      ? { version: '0.40.16' }
      : {
          models: tags.map((name, i) => ({
            name,
            digest: `digest${String(i)}`.padEnd(12, '0'),
            size: 20_000_000_000,
            details: { quantization_level: 'Q4_K_M', format: 'gguf' },
          })),
        };
    return Promise.resolve(
      new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }),
    );
  };
  return { fetch, asked };
};

const run = async (argv: string[], fetch?: Fetch): Promise<{ code: number; text: string }> => {
  const lines: string[] = [];
  const io: EvalIo = { write: (line) => lines.push(line) };
  const code = await measureMain(
    argv,
    io,
    {},
    { nowMs: () => Date.parse('2026-12-13T09:00:00Z') },
    fetch === undefined ? {} : { fetch },
  );
  return { code, text: lines.join('\n') };
};

/** Every file under a folder with the hash of its bytes: what "nothing was written" is checked on. */
const fingerprint = async (dir: string): Promise<string[]> => {
  const found: string[] = [];
  const walk = async (path: string): Promise<void> => {
    for (const entry of (await readdir(path, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        const hash = createHash('sha256')
          .update(await readFile(full))
          .digest('hex');
        found.push(`${full.slice(dir.length)} ${hash}`);
      }
    }
  };
  await walk(dir);
  return found;
};

/** The two measurements the follow-up stands beside, scripted and scored. */
const beside = async (out: string): Promise<void> => {
  const made = [
    await run(
      args(
        'generate',
        out,
        'closing',
        '--arms',
        'call:sonnet,call:haiku',
        '--profile',
        'cheap',
        ...TWO,
      ),
    ),
    await run(args('score', out, 'closing', ...TWO)),
    await run(
      args(
        'generate',
        out,
        'strategies',
        '--beside',
        'closing',
        '--arms',
        'call:haiku-think,sample:haiku,refine:haiku,refine:local-fast',
        '--profile',
        'cheap',
        '--runs',
        '2',
        '--max-cost',
        '5',
        ...TWO,
      ),
    ),
    await run(args('score', out, 'strategies', '--max-cost', '20', ...TWO)),
  ];
  for (const stage of made) expect(stage.code, stage.text).toBe(0);
};

const LOCAL_TAGS = ['qwen3.6:35b-a3b-q8_0', 'qwen3.6:35b-mlx', 'qwen3.8:27b', 'qwen3.8:27b-mlx'];
const FOLLOWUP = ['--design', DESIGN, '--run-cap', '0.30', '--max-cost', '20', ...TWO];

describe('pnpm eval:measure --fake from a design file', () => {
  it('measures, scores with two judges and reports, and writes nothing beside itself', async () => {
    const out = await tempDir();
    await beside(out);
    const closingDir = join(out, '2026-12-13-closing');
    const strategiesDir = join(out, '2026-12-13-strategies');
    const before = [await fingerprint(closingDir), await fingerprint(strategiesDir)];

    // The API arms first: the Ollama server is not asked for anything.
    const mini = server(LOCAL_TAGS);
    const api = await run(
      args(
        'generate',
        out,
        'followup',
        ...FOLLOWUP,
        '--only',
        'refine:haiku-think,call:sonnet-think',
      ),
      mini.fetch,
    );
    expect(api.code, api.text).toBe(0);
    expect(mini.asked).toEqual([]);
    expect(api.text).toContain('beside        closing, strategies (read only)');
    expect(api.text).toMatch(/design {8}.*followup\.yaml \([0-9a-f]{8}\)/);
    expect(api.text).toContain('to make       refine:haiku-think 4 of 4; call:sonnet-think 2 of 2');
    expect(api.text).not.toContain('draft-local--r1');
    const dir = join(out, '2026-12-13-followup');
    const store = fileMeasureStore(dir);
    expect(
      (await store.listAnswers()).map((a) => `${a.problemId}/${armRef(a.arm)}`).sort(),
    ).toEqual([
      'api-rate-limiting/call:sonnet-think',
      'api-rate-limiting/refine:haiku-think',
      'api-rate-limiting/refine:haiku-think',
      'oidc-migration/call:sonnet-think',
      'oidc-migration/refine:haiku-think',
      'oidc-migration/refine:haiku-think',
    ]);
    expect((await store.readManifest())?.ollama).toEqual([]);

    // Then the screen: the server lists every model but one, whose arm is left out.
    const screen = await run(args('generate', out, 'followup', ...FOLLOWUP), mini.fetch);
    expect(screen.code, screen.text).toBe(0);
    expect(mini.asked).toEqual(['/api/version', '/api/tags']);
    expect(screen.text).toContain('ollama        0.40.16;');
    expect(screen.text).toContain('llama3.3-70b NOT LISTED');
    expect(screen.text).toContain(
      'left out      draft:llama3.3-70b: the server does not list its model, and nothing is pulled',
    );
    expect(screen.text).toContain(
      'refine:haiku-think 0 of 4; call:sonnet-think 0 of 2; draft:local 2 of 2',
    );
    expect(screen.text).toContain('api-rate-limiting/draft-qwen3.8-27b-mlx--r1: draw 1,');
    expect(screen.text).not.toContain('draft-llama3.3-70b--r1');
    expect(screen.text).toContain('**The screen.**');
    const manifest = await store.readManifest();
    expect(manifest?.design).toMatchObject({
      beside: ['closing', 'strategies'],
      answerCaps: { 'call:sonnet-think': 0.23 },
    });
    expect(manifest?.ollama).toHaveLength(1);
    expect(manifest?.ollama[0]).toMatchObject({
      version: '0.40.16',
      models: {
        local: { model: 'qwen3.6:35b-a3b-q8_0', digest: 'digest000000' },
        'local-fast-think': { model: 'qwen3.6:35b-mlx', digest: 'digest100000' },
        'qwen3.8-27b-think': { model: 'qwen3.8:27b', digest: 'digest200000' },
      },
      missing: [{ alias: 'llama3.3-70b', model: 'llama3.3:70b' }],
    });
    // Six models answered two problems each, once: one run for a screen arm.
    const drafts = await store.listDrafts();
    expect(drafts.filter((d) => d.alias !== 'haiku-think')).toHaveLength(12);
    expect(drafts.every((d) => d.alias === 'haiku-think' || d.run === 1)).toBe(true);
    // A third invocation finds the same server and adds no second sighting.
    const again = await run(args('generate', out, 'followup', ...FOLLOWUP), mini.fetch);
    expect(again.code, again.text).toBe(0);
    expect(again.text).toContain('Stage 1: 0 answers made');
    expect((await store.readManifest())?.ollama).toHaveLength(1);

    // The first judge: this measurement's answers, its starting drafts, and the first rewrites.
    const dry = await run(args('score', out, 'followup', '--max-cost', '20', '--dry-run', ...TWO));
    expect(dry.code, dry.text).toBe(0);
    expect(dry.text).toContain('Dry run: nothing scored, nothing spent.');
    expect(await store.listScores()).toEqual([]);
    const first = await run(args('score', out, 'followup', '--max-cost', '20', ...TWO));
    expect(first.code, first.text).toBe(0);
    expect(first.text).toMatch(
      /judge {9}sonnet; 2 score\(s\) for each answer of .*rewrite1:haiku, rewrite1:haiku-think/,
    );
    const scores = await store.listScores();
    const scoredArms = [...new Set(scores.map((s) => armRef(s.arm)))].sort();
    expect(scoredArms).toEqual(
      [
        'call:sonnet-think',
        'draft:haiku-think',
        'draft:local',
        'draft:local-fast-think',
        'draft:local-think',
        'draft:qwen3.8-27b',
        'draft:qwen3.8-27b-mlx',
        'draft:qwen3.8-27b-think',
        'refine:haiku-think',
        'rewrite1:haiku',
        'rewrite1:haiku-think',
      ].sort(),
    );
    expect(scores.every((s) => s.judge === null && s.outcome === 'scored')).toBe(true);

    // The second judge: four arms of the measurements beside, in a folder of its own.
    const second = await run(
      args('score', out, 'followup', '--judge', 'sonnet-think', '--max-cost', '20', ...TWO),
    );
    expect(second.code, second.text).toBe(0);
    expect(second.text).toContain(
      'second judge  sonnet-think; 1 score(s) for each answer of draft:haiku, refine:haiku, call:haiku-think, call:sonnet',
    );
    expect(second.text).toContain('Stage 2, second judge sonnet-think:');
    const kept = await store.scoresOf('sonnet-think').listScores();
    expect([...new Set(kept.map((s) => armRef(s.arm)))].sort()).toEqual(
      ['call:haiku-think', 'call:sonnet', 'draft:haiku', 'refine:haiku'].sort(),
    );
    expect(kept.every((s) => s.judge === 'sonnet-think' && s.score === 1)).toBe(true);
    expect((await readdir(dir)).sort()).toEqual(
      [
        'answers',
        'drafts',
        'manifest.json',
        'report.json',
        'report.md',
        'scores',
        'scores-sonnet-think',
        'spot-check',
      ].sort(),
    );
    // The first judge's folder did not grow, and its cap is still its own.
    expect(await store.listScores()).toHaveLength(scores.length);
    expect((await store.readManifest())?.caps.scoreUsd).toBe(20);
    expect((await store.readManifest())?.design?.secondJudge?.capUsd).toBe(20);

    // The report.
    const report = await readFile(join(dir, 'report.md'), 'utf8');
    for (const heading of [
      '# Measurement: followup',
      '## Stage 1: the answers',
      '## Stage 2: the scores',
      '## Every arm',
      '## Verdicts',
      '## What cannot be told apart',
      '## Where the rubric has run out',
      '## The two judges',
      '## Round by round',
      '## The local screen',
      '## 1. Do thinking and refining stack?',
      '### `refine:haiku-think` against `draft:haiku-think`',
      '## 3. Does the second round earn its cost?',
      '## Correctness beside the other criteria',
      '## Limits',
    ]) {
      expect(report, heading).toContain(heading);
    }
    expect(report).toContain('| `call:sonnet` · closing |');
    expect(report).toContain('| `refine:haiku` · strategies |');
    expect(report).toContain('| `draft:local-fast` · strategies, starting drafts |');
    expect(report).toContain('| `rewrite1:haiku` · text of strategies, first rewrites |');
    expect(report).toContain('| `draft:haiku-think` · starting drafts |');
    expect(report).toContain('| `draft:local-think` · screen |');
    expect(report).toContain('- Ollama: version 0.40.16');
    expect(report).toContain(
      '**Not listed by the server, so its arm was left out:** `llama3.3-70b` (`llama3.3:70b`); nothing was pulled',
    );
    expect(report).toContain('except `call:sonnet-think` at $0.2300');
    expect(report).toContain('Second judge `sonnet-think`:');
    expect(report).toContain('**Scripted models (`--fake`): nothing here measures anything.**');
    // The arm that was left out has no row, and its comparisons are said to be pending.
    expect(report).not.toContain('| `draft:llama3.3-70b` · screen |');
    expect(report).toContain(
      'Not yet scored on both sides: `draft:llama3.3-70b` against `draft:local-fast`',
    );
    const spot = await readdir(join(dir, 'spot-check'));
    expect(spot.some((name) => name.startsWith('refine-haiku-think--'))).toBe(true);
    expect(spot.some((name) => name.startsWith('draft-'))).toBe(true);
    const refineCheck = await readFile(
      join(dir, 'spot-check', spot.find((n) => n.startsWith('refine-haiku-think--')) ?? ''),
      'utf8',
    );
    expect(refineCheck).toContain('## The starting draft, `draft:haiku-think`');
    expect(refineCheck).toContain('## Critique 1');

    // Nothing of the two measurements beside was touched, by any stage.
    expect(await fingerprint(closingDir)).toEqual(before[0]);
    expect(await fingerprint(strategiesDir)).toEqual(before[1]);
  }, 120_000);

  it('refuses what would change the measurement, or name what it does not have', async () => {
    const out = await tempDir();
    await beside(out);
    const cases: [string[], string][] = [
      [['--design', DESIGN, '--arms', 'call:haiku'], '--design says what --arms would'],
      [['--design', DESIGN, '--beside', 'closing'], '--design says what --beside would'],
      [['--design', join(out, 'none.yaml')], 'cannot read the design file'],
      [
        ['--design', DESIGN, '--only', 'call:nobody'],
        '--only names call:nobody, not among the arms',
      ],
      [['--design', DESIGN, '--only', 'nonsense'], '--only: "nonsense" is not'],
    ];
    for (const [rest, message] of cases) {
      const refused = await run(args('generate', out, 'followup', ...rest, ...TWO));
      expect(refused.code, refused.text).toBe(2);
      expect(refused.text).toContain(message);
    }
    expect(await readdir(out)).not.toContain('2026-12-13-followup');

    // A design that points at an arm nobody has, or stands beside a measurement that is not there.
    const stray = join(out, 'stray.yaml');
    await writeFile(
      stray,
      'profile: cheap\nruns: 1\nbeside: [closing]\narms: [call:haiku-think]\nfirstRewrites: [refine:haiku]\n',
      'utf8',
    );
    const pointing = await run(args('generate', out, 'stray', '--design', stray, ...TWO));
    expect(pointing.code).toBe(2);
    expect(pointing.text).toContain(
      'refine:haiku is named by the design, and neither this measurement nor one beside it has that arm',
    );
    const lonely = join(out, 'lonely.yaml');
    await writeFile(
      lonely,
      'profile: cheap\nruns: 1\nbeside: [nowhere]\narms: [call:haiku]\n',
      'utf8',
    );
    const alone = await run(args('generate', out, 'lonely', '--design', lonely, ...TWO));
    expect(alone.code).toBe(2);
    expect(alone.text).toContain('no measurement labelled "nowhere"');

    // Once made, its design is fixed, and its second judge is the one it names.
    const small = join(out, 'small.yaml');
    const yaml = [
      'profile: cheap',
      'runs: 1',
      'beside: [closing, strategies]',
      'arms: [call:sonnet-think]',
      'secondJudge: { alias: sonnet-think, arms: [call:sonnet] }',
      'comparisons:',
      '  - { group: top, arm: call:sonnet-think, against: call:sonnet }',
    ].join('\n');
    await writeFile(small, yaml, 'utf8');
    const made = await run(
      args('generate', out, 'small', '--design', small, '--run-cap', '0.30', ...TWO),
    );
    expect(made.code, made.text).toBe(0);
    await writeFile(small, yaml.replace('group: top', 'group: other'), 'utf8');
    const changed = await run(args('generate', out, 'small', '--design', small, ...TWO));
    expect(changed.code).toBe(2);
    expect(changed.text).toContain('that cannot be changed');
    const wrongJudge = await run(args('score', out, 'small', '--judge', 'haiku-think', ...TWO));
    expect(wrongJudge.code).toBe(2);
    expect(wrongJudge.text).toContain('has the second judge "sonnet-think", not "haiku-think"');
    const noJudge = await run(args('score', out, 'closing', '--judge', 'sonnet-think', ...TWO));
    expect(noJudge.code).toBe(2);
    expect(noJudge.text).toContain('has no second judge');
    const misplaced = await run(args('generate', out, 'small', '--judge', 'sonnet-think', ...TWO));
    expect(misplaced.code).toBe(2);
    expect(misplaced.text).toContain('--judge goes with score');
    // The second judge can be asked before the first, and for some of its arms.
    const some = await run(
      args('score', out, 'small', '--judge', 'sonnet-think', '--only', 'call:sonnet', ...TWO),
    );
    expect(some.code, some.text).toBe(0);
    expect(some.text).toContain('to give       2 scores');
    const stranger = await run(
      args('score', out, 'small', '--judge', 'sonnet-think', '--only', 'call:sonnet-think', ...TWO),
    );
    expect(stranger.code).toBe(2);
    expect(stranger.text).toContain(
      '--only names call:sonnet-think, not among the arms this stage works on',
    );
    // With no first-judge score yet, the report stops after the counts.
    const report = await readFile(join(out, '2026-12-13-small', 'report.md'), 'utf8');
    expect(report).toContain('No answer has been scored yet');
    expect(report).not.toContain('## Every arm');
  }, 120_000);

  it('stops before anything is asked when the Ollama server cannot be reached', async () => {
    const out = await tempDir();
    await beside(out);
    const down: Fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    const stopped = await run(args('generate', out, 'followup', ...FOLLOWUP), down);
    expect(stopped.code).toBe(2);
    expect(stopped.text).toContain('Ollama is unreachable');
    expect(await readdir(out)).not.toContain('2026-12-13-followup');
  }, 60_000);
});
