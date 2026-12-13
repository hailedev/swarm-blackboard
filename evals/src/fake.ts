import {
  createFakeModel,
  type FakeModel,
  type FakeResponse,
  type ModelPricing,
  type ModelRequest,
} from '@team/core';
import { z } from 'zod';

// Stand-ins for the baseline and the judge under `--fake` (and in tests): deterministic,
// schema-driven, priced so the pass cap arithmetic is exercised, billed as `fake` so
// nothing reaches the month's ledger.

export const FAKE_BASELINE_USAGE = { inputTokens: 900, outputTokens: 450 };
export const FAKE_JUDGE_USAGE = { inputTokens: 2_600, outputTokens: 500 };
export const FAKE_CRITIQUE_USAGE = { inputTokens: 1_400, outputTokens: 300 };
/** A scripted call of a model that thinks: most of its output is thinking. */
export const FAKE_THINKING_USAGE = {
  inputTokens: 900,
  outputTokens: 1_450,
  reasoningTokens: 1_000,
};
/** A scripted critique by a model that thinks. */
export const FAKE_THINKING_CRITIQUE_USAGE = {
  inputTokens: 1_400,
  outputTokens: 1_100,
  reasoningTokens: 800,
};
/**
 * An allowance this large has room to think in it (ADR-0017 gives 8,000 tokens of room on
 * top of the call's own): the scripted model then answers as one that thought.
 */
const ROOM_TO_THINK = 8_000;

/** The words the prompt's length instruction asks for (core, `lengthInstruction`); 0 when it names none. */
const wordsAskedFor = (prompt: string): number => {
  const match = /you have about (\d+) words/.exec(prompt);
  return match?.[1] === undefined ? 0 : Number(match[1]);
};

const STEP =
  'the change is made behind a switch, measured for a week against the figure agreed beforehand, and kept only if that figure moved; if it did not, the switch goes back and the reason is written down before anything else is tried.';

/**
 * A scripted answer of about three fifths of the words it was asked for: over the half
 * under which a baseline is asked for again and then void (baseline.ts), so a scripted
 * pass exercises the ordinary path. The steps repeat; it is a stand-in, not an answer.
 */
export const createFakeBaseline = (pricing: ModelPricing | null): FakeModel =>
  createFakeModel({
    id: 'fake-baseline',
    pricing,
    script: (request) => ({ object: fakeAnswer(request.prompt), usage: FAKE_BASELINE_USAGE }),
  });

const fakeAnswer = (prompt: string): { paragraphs: string[] } => {
  const paragraphs = [
    'Recommendation: adopt the smallest change that addresses the stated pain first, and measure it.',
    `Reasoning: the problem text (${String(prompt.length)} characters) names constraints that rule out the larger options; the modest option keeps them all.`,
    'Caveats: this is a scripted stand-in for a model answer, written so the harness can be exercised without spending anything.',
  ];
  const count = (): number => paragraphs.join(' ').split(/\s+/).length;
  const target = Math.ceil(wordsAskedFor(prompt) * 0.6);
  for (let step = 1; count() < target; step += 1) {
    paragraphs.push(`Step ${String(step)}: ${STEP}`);
  }
  return { paragraphs };
};

const hash = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const answersIn = (prompt: string): { A: string; B: string } => {
  const a = prompt.indexOf('# Answer A\n\n');
  const b = prompt.indexOf('# Answer B\n\n');
  if (a === -1 || b === -1) return { A: prompt, B: prompt };
  return { A: prompt.slice(a + 12, b).trim(), B: prompt.slice(b + 12).trim() };
};

/** The answer of a solo prompt (judge.ts, `soloJudgePrompt`): everything after "# Answer". */
const soloAnswerIn = (prompt: string): string => {
  const at = prompt.indexOf('# Answer\n\n');
  return at === -1 ? prompt : prompt.slice(at + 10).trim();
};

/** Whether the request is a critique's (strategies.ts): its schema asks for `findings`. */
const asksForFindings = (request: ModelRequest<unknown>): boolean =>
  (z.toJSONSchema(request.schema) as { properties?: Record<string, unknown> }).properties?.[
    'findings'
  ] !== undefined;

/** The answer a critique's prompt holds (strategies.ts, `renderCritiquePrompt`). */
const reviewedAnswerIn = (prompt: string): string => {
  const at = prompt.indexOf('# Answer under review\n\n');
  return at === -1 ? prompt : prompt.slice(at + 23).trim();
};

const FAKE_FINDINGS = [
  [],
  [
    {
      where: 'Step 2',
      problem: 'Scripted finding: the figure agreed beforehand is never named.',
      severity: 'major',
      fix: 'Name the figure and who agrees it.',
    },
    {
      where: 'Caveats',
      problem: 'Scripted finding: one caveat repeats the recommendation.',
      severity: 'minor',
      fix: 'Say what would change the recommendation.',
    },
  ],
  [
    {
      where: 'Recommendation',
      problem: 'Scripted finding: one success criterion is not answered.',
      severity: 'blocking',
      fix: 'Answer it with its steps.',
    },
  ],
] as const;

/** What a scripted merge says when it names its drafts (draft-mentions.ts finds both sentences). */
const FAKE_NAMING = 'Draft 2 has the better figure. Both drafts agree on the order of the steps.';

/**
 * The model behind the calls of a trial strategy that are not drafts (strategies.ts,
 * ADR-0017). A merge, a rewrite and a thinking call are answered as the scripted baseline
 * answers; a critique with findings drawn from a hash of the answer it reviews, so a
 * scripted measurement walks the paths of a refine arm: clean at once, one rewrite, two.
 * And the paths of ADR-0018, each by a hash of the prompt: one merge in three names its
 * drafts, and half of those still do when asked again; about one rewrite in seven uses
 * its whole allowance, and so is not kept.
 */
export const createFakeStep = (pricing: ModelPricing | null): FakeModel =>
  createFakeModel({
    id: 'fake-step',
    pricing,
    script: (request): FakeResponse => {
      const thinks = (request.maxOutputTokens ?? 0) >= ROOM_TO_THINK;
      if (asksForFindings(request)) {
        const findings = FAKE_FINDINGS[hash(reviewedAnswerIn(request.prompt)) % 3] ?? [];
        return {
          object: { findings },
          usage: thinks ? FAKE_THINKING_CRITIQUE_USAGE : FAKE_CRITIQUE_USAGE,
        };
      }
      const answer = fakeAnswer(request.prompt);
      const draw = hash(request.prompt);
      if (request.tags.role === 'eval-merge') {
        const names = request.prompt.includes('Previous answer:') ? draw % 2 === 0 : draw % 3 === 0;
        return {
          object: names ? { paragraphs: [...answer.paragraphs, FAKE_NAMING] } : answer,
          usage: FAKE_BASELINE_USAGE,
        };
      }
      if (request.tags.role === 'eval-revise' && draw % 7 === 3) {
        return {
          object: answer,
          usage: {
            ...FAKE_BASELINE_USAGE,
            outputTokens: request.maxOutputTokens ?? FAKE_BASELINE_USAGE.outputTokens,
          },
        };
      }
      return {
        object: answer,
        usage:
          request.tags.role === 'eval-think' || thinks ? FAKE_THINKING_USAGE : FAKE_BASELINE_USAGE,
      };
    },
  });

type JudgeSchemaShape = {
  properties?: {
    A?: { properties?: Record<string, unknown> };
    scores?: { properties?: Record<string, unknown> };
  };
};

/** The rubric's criterion ids, and whether the schema is the solo one (one answer, `scores`). */
const criteriaOf = (schema: z.ZodType): { ids: string[]; solo: boolean } => {
  const json = z.toJSONSchema(schema) as JudgeSchemaShape;
  const solo = json.properties?.scores?.properties;
  return solo === undefined
    ? { ids: Object.keys(json.properties?.A?.properties ?? {}), solo: false }
    : { ids: Object.keys(solo), solo: true };
};

/**
 * Scores each answer from a hash of its own text and the criterion, so the same pair
 * judged in the other order gets the same scores: no position bias, perfect consistency.
 * Answers the solo schema too (one answer, no comparison).
 */
export const createFakeJudge = (
  pricing: ModelPricing | null,
  /** A second scripted judge (ADR-0020) scores from another hash, so the two differ. */
  second: { id: string; salt: string } | null = null,
): FakeModel =>
  createFakeModel({
    id: second?.id ?? 'fake-judge',
    pricing,
    script: (request) => {
      const answers = answersIn(request.prompt);
      const { ids: criteria, solo } = criteriaOf(request.schema);
      const scoresFor = (text: string) =>
        Object.fromEntries(
          criteria.map((id) => [
            id,
            {
              score: 1 + (hash(`${second?.salt ?? ''}${id}:${text}`) % 3),
              reason: `Scripted score for ${id}.`,
            },
          ]),
        );
      // One answer alone: the same score its text gets in a pair, so the scripted judge
      // is as indifferent to company as it is to order.
      if (solo) {
        return {
          object: {
            scores: scoresFor(soloAnswerIn(request.prompt)),
            note: 'Scripted solo judgement.',
          },
          usage: FAKE_JUDGE_USAGE,
        };
      }
      const A = scoresFor(answers.A);
      const B = scoresFor(answers.B);
      const total = (scores: Record<string, { score: number }>) =>
        Object.values(scores).reduce((sum, s) => sum + s.score, 0);
      return {
        object: {
          A,
          B,
          overall: total(A) > total(B) ? 'A' : total(B) > total(A) ? 'B' : 'tie',
          note: 'Scripted judgement.',
        },
        usage: FAKE_JUDGE_USAGE,
      };
    },
  });
