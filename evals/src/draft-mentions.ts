// What a merged answer must not say (evals/prompts/merger.md): that it was made from
// drafts. The prompt carries the rule, and in the tuning rounds of 2026-12-13 two of the
// ten merges of `local-fast` drafts broke it all the same ("the Sliding Window Log (Drafts 1
// and 2)", "Neither draft's four-week timeline is realistic … Draft 2's idea …"). This
// module finds such sentences so the merge can be asked for once more (ADR-0018), as the
// swarm's write-up is for a leak (ADR-0016, packages/core write-up-leaks.ts, whose shape
// this follows). It never edits an answer.
//
// "Draft" is an honest word in these problems: an API answer cites an IETF draft, a plan
// has someone draft a policy. So the patterns are phrases, not words: a draft with a number,
// drafts counted or told apart ("both drafts", "neither draft", "the other draft"), the
// drafts as a group that says things, and the analysts the merger's prompt speaks of. And a
// word the problem statement itself uses is never held against the answer.

const SENTENCE_END = /(?<=[.!?])\s+/;

// "Draft 2", "(Drafts 1 and 3)", "draft B". The letter is matched in capitals only:
// "draft a policy" is honest.
const NUMBERED = /\bdrafts?\s+[1-9]\b/i;
const LETTERED = /\b[Dd]rafts?\s+[A-C]\b/;
// "neither draft", "both drafts", "all three drafts", "one of the drafts", "the other draft".
const COUNTED =
  /\b(?:neither|either|both|all|each|every|one|two|three|another|other|several|some)(?:\s+of)?(?:\s+the)?(?:\s+(?:two|three|other))?\s+drafts?\b/i;
// "the drafts agree", "the three drafts", "the drafts' timelines".
const AS_A_GROUP =
  /\bthe\s+(?:(?:two|three|other|earlier|previous|remaining)\s+)?drafts\b|\bdrafts['’]|\bdrafts\s+(?:agree|disagree|differ|diverge|converge|conflict|propose|suggest|recommend)\b/i;
// "the first draft's", "the second draft proposes": told apart by order, and saying things.
const ORDERED =
  /\b(?:first|second|third)\s+draft(?:['’]s\b|\s+(?:proposes|suggests|recommends|argues|says|claims|assumes|states|gives|puts|sets|uses|has|had|was)\b)/i;

// The merger's prompt calls the drafts' writers "analysts".
const ANALYSTS =
  /\b(?:the|one|another|both|two|three|all|each|several|some)(?:\s+(?:two|three|other))?\s+analysts?\b|\banalysts\s+(?:agree|disagree|differ|propose|suggest|recommend)\b/i;

interface Family {
  /** The word that, used by the problem statement, makes the family's phrases honest. */
  word: RegExp;
  patterns: readonly RegExp[];
}

const FAMILIES: readonly Family[] = [
  { word: /\bdrafts?\b/i, patterns: [NUMBERED, LETTERED, COUNTED, AS_A_GROUP, ORDERED] },
  { word: /\banalysts?\b/i, patterns: [ANALYSTS] },
];

/** The most sentences a second request is shown or a record keeps. */
export const MAX_MENTIONS_REPORTED = 5;
const MAX_SENTENCE_CHARS = 240;

const clip = (sentence: string): string =>
  sentence.length <= MAX_SENTENCE_CHARS
    ? sentence
    : `${sentence.slice(0, MAX_SENTENCE_CHARS - 1).trimEnd()}…`;

/**
 * The sentences of a merged answer that name the drafts it was made from, in the order
 * they appear, each once and clipped, at most `MAX_MENTIONS_REPORTED`. Empty when the
 * answer is clean. `problemText` is the statement with its constraints and success
 * criteria: a family of phrases whose word the problem itself uses is not looked for.
 */
export const findDraftMentions = (answer: string, problemText: string): string[] => {
  const patterns = FAMILIES.filter((family) => !family.word.test(problemText)).flatMap(
    (family) => family.patterns,
  );
  const found: string[] = [];
  for (const paragraph of answer.split(/\n+/)) {
    for (const raw of paragraph.split(SENTENCE_END)) {
      const sentence = raw.trim();
      if (sentence.length === 0) continue;
      if (!patterns.some((pattern) => pattern.test(sentence))) continue;
      const clipped = clip(sentence);
      if (!found.includes(clipped)) found.push(clipped);
      if (found.length === MAX_MENTIONS_REPORTED) return found;
    }
  }
  return found;
};
