import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { loadIdeasDesign, parseIdeasDesign, poolSize, slotsOf, aliasesOf } from './ideas-design';
import {
  heldOutFirst,
  IDEA_FIELDS,
  loadIdeaProblems,
  parseIdeaProblemFile,
} from './ideas-problems';
import {
  changedIdeaPrompts,
  flatRefs,
  ideaPromptRefs,
  loadIdeaPrompts,
  type IdeaPromptRefs,
} from './ideas-prompts';

// The files a measurement of idea pools is made from (ADR-0022): the ten problems, the
// seven prompts and the design. The tests run from the package's folder or from the root:
// either way the files are found beside this file's package.

const PROBLEMS_DIR = fileURLToPath(new URL('../idea-problems', import.meta.url));
const PROMPTS_DIR = fileURLToPath(new URL('../prompts/ideas', import.meta.url));
const REHEARSAL = fileURLToPath(
  new URL('../measurements/idea-pools-rehearsal.yaml', import.meta.url),
);
const BRIEFS = ['pragmatist', 'contrarian', 'outsider', 'long-view'];

describe('the idea problems', () => {
  it('are ten, two to a field, with three of them the development set', async () => {
    const loaded = await loadIdeaProblems(PROBLEMS_DIR);
    if (!loaded.ok) throw new Error(loaded.error);
    const problems = loaded.value;
    expect(problems).toHaveLength(10);
    for (const field of IDEA_FIELDS) {
      expect(problems.filter((p) => p.field === field)).toHaveLength(2);
    }
    expect(problems.filter((p) => p.set === 'development').map((p) => p.id)).toEqual([
      'day-old-bread',
      'camera-trap-archive',
      'choir-anniversary',
    ]);
    // The seven that are held out cover every field.
    expect(new Set(problems.filter((p) => p.set === 'held-out').map((p) => p.field)).size).toBe(5);
    // Each ends on what is asked, and is long enough to state its limits.
    for (const problem of problems) {
      expect(problem.statement.endsWith('?')).toBe(true);
      expect(problem.statement.split(/\s+/).length).toBeGreaterThan(50);
      expect(problem.statement).not.toContain('\n');
    }
  });

  it('are worked through with the held-out ones first, each set in file order', async () => {
    const loaded = await loadIdeaProblems(PROBLEMS_DIR);
    if (!loaded.ok) throw new Error(loaded.error);
    expect(heldOutFirst(loaded.value).map((p) => p.id)).toEqual([
      'bus-app-occasional-riders',
      'on-call-load',
      'village-water-pump',
      'school-air-study',
      'street-of-strangers',
      'empty-market-hall',
      'museum-in-store',
      'day-old-bread',
      'camera-trap-archive',
      'choir-anniversary',
    ]);
  });

  it('refuse a file with no front matter, an unknown field or no statement', () => {
    const file =
      '---\nid: a-problem\ntitle: T\nfield: arts\nset: held-out\n---\nWhat could be done?\n';
    expect(parseIdeaProblemFile(file)).toEqual({
      ok: true,
      value: {
        id: 'a-problem',
        title: 'T',
        field: 'arts',
        set: 'held-out',
        statement: 'What could be done?',
      },
    });
    expect(parseIdeaProblemFile(file.replace(/\n/g, '\r\n')).ok).toBe(true);
    expect(parseIdeaProblemFile('What could be done?')).toMatchObject({ ok: false });
    expect(parseIdeaProblemFile(file.replace('arts', 'sport'), 'p.md')).toMatchObject({
      ok: false,
      error: expect.stringContaining('p.md: field') as string,
    });
    expect(parseIdeaProblemFile(file.replace('What could be done?', ''))).toMatchObject({
      ok: false,
    });
    expect(parseIdeaProblemFile('---\nid: x\n# never closed')).toMatchObject({ ok: false });
  });

  it('say so when the folder is not there', async () => {
    expect(await loadIdeaProblems('no/such/dir')).toMatchObject({ ok: false });
  });
});

/**
 * The version each prompt file stands at, and the hash of the file at that version. A
 * change to a prompt's text changes its hash and fails this test: bump `version:` in the
 * file's front matter, then record the new pair here.
 */
const PINNED: IdeaPromptRefs = {
  generator: {
    version: 1,
    sha256: '1d500039466d4a39fdac524622e185532fef896278a8cb9290ea0ed3b4ce3457',
  },
  briefs: {
    pragmatist: {
      version: 1,
      sha256: 'd230a1c0e3350b0fe217a74c2b4af7d7debc3e79f624fdae5afc7a695c06c65f',
    },
    contrarian: {
      version: 1,
      sha256: '50ad37dba004160def96127fba741dc3c2239ece2fb1e32b5971b4015fddf93b',
    },
    outsider: {
      version: 1,
      sha256: '6377518656febba79446ed97baea26dd58ba8b06660f05fa25bc4eddbf1efb3e',
    },
    'long-view': {
      version: 1,
      sha256: 'fc02eca6082edadf70862800a84d03c63f1f4d33d5cf62670b13230dd0a40980',
    },
  },
  rater: {
    version: 2,
    sha256: 'afdd94775c1967322a11698f16a57810dac2cc0170f268c038577a7c5432033c',
  },
  sameIdea: {
    version: 1,
    sha256: '0609cdc2e29ad15084924e4b11ccebff4f84b1aac31d0d05a6a0f34d01c38ff2',
  },
};

describe('the idea prompt files', () => {
  it('stand at the versions and hashes pinned here', async () => {
    const loaded = await loadIdeaPrompts(BRIEFS, PROMPTS_DIR);
    if (!loaded.ok) throw new Error(loaded.error);
    expect(ideaPromptRefs(loaded.value)).toEqual(PINNED);
  });

  it('carry no front matter into the text a model is sent', async () => {
    const loaded = await loadIdeaPrompts(BRIEFS, PROMPTS_DIR);
    if (!loaded.ok) throw new Error(loaded.error);
    const texts = [
      loaded.value.generator.text,
      loaded.value.rater.text,
      loaded.value.sameIdea.text,
      ...Object.values(loaded.value.briefs).map((brief) => brief.text),
    ];
    for (const text of texts) {
      expect(text).not.toMatch(/^(---|version:)/m);
      expect(text.endsWith('\n')).toBe(false);
    }
    // The rater is told what each rating means, and never who made an idea.
    expect(loaded.value.rater.text).toContain('- 0: does not fit');
    expect(loaded.value.rater.text).toContain('- 3: very good');
    // And that an idea is rated for itself, not for how fully it is written up (version 2).
    expect(loaded.value.rater.text).toContain(
      'Rate the idea itself, not how fully it is written up.',
    );
    // A brief is one passage: what a briefed call adds to a plain one.
    for (const brief of Object.values(loaded.value.briefs)) expect(brief.text).not.toContain('\n');
  });

  it('name the file that is missing, and the files that changed', async () => {
    const missing = await loadIdeaPrompts([...BRIEFS, 'optimist'], PROMPTS_DIR);
    expect(!missing.ok && missing.error).toContain('brief-optimist.md');
    const other: IdeaPromptRefs = {
      ...PINNED,
      rater: { version: 2, sha256: 'f'.repeat(64) },
      briefs: { ...PINNED.briefs, outsider: { version: 3, sha256: 'e'.repeat(64) } },
    };
    expect(changedIdeaPrompts(PINNED, PINNED)).toEqual([]);
    const changed = changedIdeaPrompts(PINNED, other);
    expect(changed).toHaveLength(2);
    expect(changed[0]).toContain('brief-outsider.md is version 3');
    expect(changed[1]).toContain('rater.md is version 2');
    expect(Object.keys(flatRefs(PINNED))).toEqual([
      'generator',
      'brief-pragmatist',
      'brief-contrarian',
      'brief-outsider',
      'brief-long-view',
      'rater',
      'same-idea',
    ]);
  });
});

describe('the design file', () => {
  it('of the rehearsal names the team in order, one yardstick, and no threshold yet', async () => {
    const design = await loadIdeasDesign(REHEARSAL);
    if (!design.ok) throw new Error(design.error.join('\n'));
    expect(design.value.team).toEqual([
      'qwen3.8-27b',
      'gemma4-31b',
      'mistral-small3.2-24b',
      'granite4.2-30b',
    ]);
    expect(design.value.yardsticks).toEqual([{ alias: 'haiku-think', briefed: true }]);
    expect(design.value.sets).toEqual(['development']);
    expect(design.value.sameIdeaDistance).toBeNull();
    expect(design.value.temperature).toBe(1);
    expect(poolSize(design.value)).toBe(32);
    expect(design.value.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(aliasesOf(design.value)).toEqual(['haiku-think', ...design.value.team]);
  });

  const text = [
    'sets: [development, held-out]',
    'team: [a, b]',
    'yardsticks:',
    '  - { alias: y }',
    '  - { alias: z, briefed: false }',
    'briefs: [pragmatist, contrarian]',
    'ideasPerAnswer: 3',
    'plainAnswers: 2',
    'tokensPerIdea: 200',
    'maxDraws: 3',
    'temperature: 1',
    'embedder: e',
    'rater: { alias: r, batchSize: 4, maxOutputTokens: 600, thinkingRoomTokens: 0 }',
    'pairs: { perProblem: 4, closest: 40, maxOutputTokens: 600 }',
    'sameIdeaDistance: 0.2',
    'goodRating: 2',
    'seed: 7',
    '',
  ].join('\n');

  it('gives every model its plain answers and its list, and the briefed ones unless it says not', () => {
    const design = parseIdeasDesign(text, 'd.yaml');
    if (!design.ok) throw new Error(design.error.join('\n'));
    expect(
      slotsOf(design.value, 'a').map((slot) => [slot.name, slot.kind, slot.count, slot.brief]),
    ).toEqual([
      ['plain-1', 'plain', 3, null],
      ['plain-2', 'plain', 3, null],
      ['brief-pragmatist', 'brief', 3, 'pragmatist'],
      ['brief-contrarian', 'brief', 3, 'contrarian'],
      ['list', 'list', 6, null],
    ]);
    expect(slotsOf(design.value, 'y')).toHaveLength(5);
    expect(slotsOf(design.value, 'z').map((slot) => slot.name)).toEqual([
      'plain-1',
      'plain-2',
      'list',
    ]);
    expect(design.value.thinkingRoomTokens).toBe(8_000);
  });

  it('refuses pools of unequal size, a name given twice, and what it cannot read', () => {
    const unequal = parseIdeasDesign(text.replace('team: [a, b]', 'team: [a, b, c]'), 'd.yaml');
    expect(!unequal.ok && unequal.error[0]).toContain('must be as many as each other');
    const twice = parseIdeasDesign(text.replace('alias: y', 'alias: a'), 'd.yaml');
    expect(!twice.ok && twice.error).toEqual(['d.yaml: the alias a is named twice']);
    const brief = parseIdeasDesign(
      text.replace('briefs: [pragmatist, contrarian]', 'briefs: [pragmatist, pragmatist]'),
      'd.yaml',
    );
    expect(!brief.ok && brief.error).toEqual(['d.yaml: the brief pragmatist is named twice']);
    expect(parseIdeasDesign(`${text}extra: 1\n`, 'd.yaml')).toMatchObject({ ok: false });
    expect(
      parseIdeasDesign(text.replace('goodRating: 2', 'goodRating: 5'), 'd.yaml'),
    ).toMatchObject({
      ok: false,
    });
    expect(parseIdeasDesign('team: [a', 'd.yaml')).toMatchObject({ ok: false });
  });

  it('is another design when a line of it changes', () => {
    const one = parseIdeasDesign(text, 'd.yaml');
    const other = parseIdeasDesign(
      text.replace('sameIdeaDistance: 0.2', 'sameIdeaDistance: 0.25'),
      'd.yaml',
    );
    expect(one.ok && other.ok && one.value.sha256 !== other.value.sha256).toBe(true);
  });

  it('says so when the file is not there', async () => {
    expect(await loadIdeasDesign('no/such/design.yaml')).toEqual({
      ok: false,
      error: ['cannot read the design file no/such/design.yaml'],
    });
  });
});
