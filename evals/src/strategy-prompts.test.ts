import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  changedPrompts,
  loadStrategyPrompts,
  parseStrategyPrompt,
  promptRefs,
  STRATEGY_PROMPT_NAMES,
  type StrategyPromptRefs,
} from './strategy-prompts';

// The tests run from the package's folder (`pnpm --filter`) or from the root: either way
// the prompts are found beside this file's package.
const PROMPTS_DIR = fileURLToPath(new URL('../prompts', import.meta.url));

/**
 * The version each prompt file stands at, and the hash of the file at that version. A change
 * to a prompt's text changes its hash and fails this test: bump `version:` in the file's
 * front matter, then record the new pair here. Answers made with the old text stay
 * recognisable by the version and the hash their records carry.
 */
const PINNED: StrategyPromptRefs = {
  merger: {
    version: 1,
    sha256: '2cdfaf1a4c4c6021144a5807e612aa6f877f96914bdca9f6d218de43fc4d1dd3',
  },
  critic: {
    version: 1,
    sha256: 'dd4817ec0d9c4781fcf802c9af54dfb02ae64632c2d910836385a0a999e8761e',
  },
  reviser: {
    version: 1,
    sha256: 'fc7e4c32a46f5a658eb31ce8c7c22b2c5f9c6dc5de48341ffc97ae5af83416f5',
  },
};

describe('the strategy prompt files', () => {
  it('stand at the versions and hashes pinned here', async () => {
    const loaded = await loadStrategyPrompts(PROMPTS_DIR);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(promptRefs(loaded.value)).toEqual(PINNED);
  });

  it('carry no front matter into the text a model is sent', async () => {
    const loaded = await loadStrategyPrompts(PROMPTS_DIR);
    if (!loaded.ok) throw new Error(loaded.error);
    for (const name of STRATEGY_PROMPT_NAMES) {
      const text = loaded.value[name].text;
      expect(text.startsWith('# ')).toBe(true);
      expect(text).not.toMatch(/^(---|version:)/m);
      expect(text.endsWith('\n')).toBe(false);
    }
  });

  it('say that the file is missing, by its path', async () => {
    const loaded = await loadStrategyPrompts('no/such/dir');
    expect(loaded).toMatchObject({ ok: false });
    expect(!loaded.ok && loaded.error).toContain('merger.md');
  });
});

describe('parseStrategyPrompt', () => {
  const file = '---\nversion: 3\n---\n\n# A prompt\n\nDo this.\n';

  it('reads the version, hashes the whole file and keeps the body as the text', () => {
    const parsed = parseStrategyPrompt(file, 'p.md');
    expect(parsed).toMatchObject({
      ok: true,
      value: { version: 3, text: '# A prompt\n\nDo this.' },
    });
    expect(parsed.ok && parsed.value.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes a file the same whatever its line endings', () => {
    const unix = parseStrategyPrompt(file, 'p.md');
    const windows = parseStrategyPrompt(file.replace(/\n/g, '\r\n'), 'p.md');
    expect(unix.ok && windows.ok && unix.value.sha256 === windows.value.sha256).toBe(true);
    expect(windows.ok && windows.value.text).toBe('# A prompt\n\nDo this.');
  });

  it('changes the hash with the text and with the version', () => {
    const hashOf = (raw: string): string => {
      const parsed = parseStrategyPrompt(raw, 'p.md');
      return parsed.ok ? parsed.value.sha256 : '';
    };
    expect(hashOf(file.replace('Do this.', 'Do that.'))).not.toBe(hashOf(file));
    expect(hashOf(file.replace('version: 3', 'version: 4'))).not.toBe(hashOf(file));
  });

  it('refuses a file without a version it can read', () => {
    expect(parseStrategyPrompt('# A prompt\n', 'p.md')).toMatchObject({ ok: false });
    expect(parseStrategyPrompt('---\nversion: 3\n# never closed\n', 'p.md')).toMatchObject({
      ok: false,
    });
    expect(parseStrategyPrompt('---\nversion: three\n---\n# A prompt\n', 'p.md')).toMatchObject({
      ok: false,
    });
    expect(parseStrategyPrompt('---\nversion: 3\n---\n\n', 'p.md')).toMatchObject({ ok: false });
  });
});

describe('changedPrompts', () => {
  const ref = (version: number, fill: string) => ({ version, sha256: fill.repeat(64) });
  const stored: StrategyPromptRefs = {
    merger: ref(1, 'a'),
    critic: ref(1, 'b'),
    reviser: ref(2, 'c'),
  };

  it('is empty while every file is the one the measurement was made with', () => {
    expect(changedPrompts(stored, { ...stored })).toEqual([]);
  });

  it('names each file that differs, with both versions', () => {
    const lines = changedPrompts(stored, { ...stored, critic: ref(2, 'd') });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('critic.md is version 2 (dddddddd)');
    expect(lines[0]).toContain('made with version 1 (bbbbbbbb)');
  });
});
