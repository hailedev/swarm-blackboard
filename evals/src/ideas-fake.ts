import {
  createFakeModel,
  type FakeModel,
  type FakeResponse,
  type ModelPricing,
  type ModelRequest,
} from '@team/core';
import { z } from 'zod';

import type { Embedder } from './ideas-embed';
import type { Idea } from './ideas-store';

// Stand-ins for the models of a measurement of idea pools under `--fake`, and in tests
// (ADR-0022): deterministic, priced so the stage caps are exercised, billed as `fake` so
// nothing reaches the month's ledger. They are not models: the ideas come from a bank, and
// a rating is a hash of the idea's text.

const hash = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const SUBJECTS = [
  'a weekly open table',
  'a shared notebook',
  'a volunteer rota',
  'a small pilot',
  'a public map',
  'a standing order',
  'a lending shelf',
  'a monthly review',
];
const MEANS = [
  'run by two people who already do the work',
  'paid for by what it saves in the first month',
  'announced where the people concerned already look',
  'tried for six weeks and kept only if it is used',
  'handed to whoever asks for it first',
  'built from what is already in the store room',
];

/** The scripted bank: 48 ideas, each a subject done by some means. */
export const FAKE_IDEA_BANK: readonly Idea[] = SUBJECTS.flatMap((subject, s) =>
  MEANS.map((means, m) => ({
    title: `Start ${subject} (${String(s * MEANS.length + m + 1)})`,
    description: `Set up ${subject}, ${means}. It gives people one plain thing to do next.`,
  })),
);

/** The number a prompt asks for (ideas-generate.ts, `countSentence`); 0 when it names none. */
const countAskedFor = (prompt: string): number => {
  const match = /Give exactly (\d+) ideas\./.exec(prompt);
  return match?.[1] === undefined ? 0 : Number(match[1]);
};

/** An allowance this large has room to think in it: the scripted model answers as one that thought. */
const ROOM_TO_THINK = 8_000;

/**
 * A scripted model that gives ideas. Which ideas depends on the prompt and on how many
 * calls came before, so two answers to one prompt differ and overlap. About one call in
 * nine comes back two ideas short, and one in thirteen with one too many, so a scripted
 * measurement walks the draw-again rule and the trimming of a long answer.
 */
export const createFakeIdeaModel = (pricing: ModelPricing | null): FakeModel =>
  createFakeModel({
    id: 'fake-ideas',
    pricing,
    script: (request, callIndex): FakeResponse => {
      const asked = countAskedFor(request.prompt);
      const draw = hash(request.prompt) + callIndex * 7;
      const given = draw % 9 === 4 ? Math.max(0, asked - 2) : draw % 13 === 5 ? asked + 1 : asked;
      const briefed = request.prompt.includes('# Your brief');
      const ideas = Array.from({ length: given }, (_, k): Idea => {
        const idea = FAKE_IDEA_BANK[(draw + k * 5) % FAKE_IDEA_BANK.length] ?? {
          title: 'Start something',
          description: 'Set something up.',
        };
        return briefed
          ? { ...idea, description: `${idea.description} It follows the brief.` }
          : idea;
      });
      const thinks = (request.maxOutputTokens ?? 0) >= ROOM_TO_THINK + asked * 100;
      return {
        object: { ideas },
        usage: {
          inputTokens: 400,
          outputTokens: given * 40 + (thinks ? 1_000 : 0),
          reasoningTokens: thinks ? 1_000 : 0,
        },
      };
    },
  });

const has = (request: ModelRequest<unknown>, property: string): boolean =>
  (z.toJSONSchema(request.schema) as { properties?: Record<string, unknown> }).properties?.[
    property
  ] !== undefined;

/** The numbered ideas of a rater's prompt (ideas-rate.ts, `ratingPrompt`). */
const ideasIn = (prompt: string): { n: number; text: string }[] =>
  [...prompt.matchAll(/^(\d+)\. (.+)$/gm)].map((match) => ({
    n: Number(match[1]),
    text: match[2] ?? '',
  }));

/** The pairs of a judge's prompt (ideas-pairs.ts, `pairsPrompt`). */
const pairsIn = (prompt: string): { n: number; first: string; second: string }[] =>
  [...prompt.matchAll(/^Pair (\d+)\nA: (.+)\nB: (.+)$/gm)].map((match) => ({
    n: Number(match[1]),
    first: match[2] ?? '',
    second: match[3] ?? '',
  }));

const titleOf = (text: string): string => text.split('. ')[0]?.toLowerCase() ?? '';

/**
 * A scripted rater and pair judge in one. An idea's rating is a hash of its text, so the
 * same text is rated the same wherever it is met; two ideas are the same when their titles
 * are. About one prompt in five is answered with its last item left out the first time it
 * is asked, and in full the second, so a scripted measurement walks the second request.
 */
export const createFakeRater = (pricing: ModelPricing | null): FakeModel => {
  const seen = new Map<string, number>();
  return createFakeModel({
    id: 'fake-rater',
    pricing,
    script: (request): FakeResponse => {
      const times = (seen.get(request.prompt) ?? 0) + 1;
      seen.set(request.prompt, times);
      const short = times === 1 && hash(request.prompt) % 5 === 0;
      const usage = {
        inputTokens: Math.ceil(request.prompt.length / 4),
        outputTokens: 1_500,
        reasoningTokens: 900,
      };
      if (has(request, 'judgements')) {
        const pairs = pairsIn(request.prompt);
        return {
          object: {
            judgements: (short ? pairs.slice(0, -1) : pairs).map((pair) => ({
              n: pair.n,
              same: titleOf(pair.first) === titleOf(pair.second),
            })),
          },
          usage,
        };
      }
      const ideas = ideasIn(request.prompt);
      return {
        object: {
          ratings: (short ? ideas.slice(0, -1) : ideas).map((idea) => ({
            n: idea.n,
            rating: hash(idea.text) % 4,
          })),
        },
        usage,
      };
    },
  });
};

const DIMENSIONS = 96;

/** A scripted embedder: a bag of words hashed into a fixed number of places. Texts that share words are close. */
export const createFakeEmbedder = (): Embedder => ({
  model: 'fake-embedder',
  digest: null,
  embed: (texts) =>
    Promise.resolve({
      ok: true,
      value: texts.map((text) => {
        const vector = Array.from({ length: DIMENSIONS }, () => 0);
        for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
          const at = hash(word) % DIMENSIONS;
          vector[at] = (vector[at] ?? 0) + 1;
        }
        return vector;
      }),
    }),
});
