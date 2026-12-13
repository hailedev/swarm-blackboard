// What a merged answer must not say (evals/prompts/merger.md): that it was made from
// drafts. The prompt carries the rule, and in the tuning rounds of 2026-12-13 two of the
// ten merges of `local-fast` drafts broke it all the same ("the Sliding Window Log (Drafts 1
// and 2)", "Neither draft's four-week timeline is realistic … Draft 2's idea …"). This
// module finds such sentences so the merge can be asked for once more (ADR-0018), as the
// swarm's write-up is for a leak (ADR-0016, packages/core write-up-leaks.ts, whose shape
// this follows). It never edits an answer.
//
// "Draft" and "analyst" are honest words in these problems: an API answer cites an IETF
// draft, a plan has someone draft a policy, a writing club has its teenagers bring a draft,
// a growth team has an analyst. So the patterns are phrases, not words, and narrow ones:
//
//   the label     "Draft 2", "(Drafts 1 and 3)": what the merger's prompt calls its drafts;
//   told apart    "neither draft", "both drafts", "one of the drafts", "the other draft";
//   as speakers   "the drafts disagree", "the second draft proposes", "the analysts agree":
//                 a draft or an analyst with a verb of saying, or a possessive.
//
// A word the problem statement itself uses is never held against the answer. And where the
// drafts that were merged themselves speak of drafts or of analysts, only the label is
// looked for: the rest are then honest words of this answer's own subject.
//
// The patterns were narrowed after the first ten merges they were used on in earnest
// (2026-12-13), where they asked twice and were wrong twice: "comparing a week-two draft
// with the final product" (the teenagers' own drafts) and "data work done by the analyst
// and one engineer" (the plan's own analyst). Both real cases above carry the label.

const SENTENCE_END = /(?<=[.!?])\s+/;

// "Draft 2", "(Drafts 1 and 3)", "draft B". The letter is matched in capitals only:
// "draft a policy" is honest.
const NUMBERED = /\bdrafts?\s+[1-9]\b/i;
const LETTERED = /\b[Dd]rafts?\s+[A-C]\b/;

// "neither draft", "both drafts", "all three drafts", "one of the drafts", "the three
// drafts", "the other draft". Each starts as a word of its own: "a week-two draft" does not.
const TOLD_APART =
  /(?<![\w-])(?:neither\s+draft|both\s+drafts|all\s+three\s+drafts|(?:one|two|each|either|neither|both|all)\s+of\s+the\s+(?:(?:two|three)\s+)?drafts|the\s+(?:two|three)\s+drafts|the\s+other\s+drafts?)\b/i;

// What a source does and a teenager's draft does not: it says things.
const SAYS = String.raw`(?:agree|agrees|agreed|disagree|disagrees|disagreed|differ|differs|differed|diverge|diverges|conflict|conflicts|propose|proposes|proposed|suggest|suggests|suggested|recommend|recommends|recommended|argue|argues|argued|assume|assumes|assumed|claim|claims|claimed|say|says|said|state|states|stated)`;
// "the drafts disagree", "the drafts' timelines".
const DRAFTS_SAY = new RegExp(String.raw`\bdrafts['’]|\bthe\s+drafts\s+${SAYS}\b`, 'i');
// "the second draft proposes", "the first draft's figure", "one draft suggests".
const A_DRAFT_SAYS = new RegExp(
  String.raw`(?<![\w-])(?:first|second|third|one|another|each|either)\s+draft(?:['’]s\b|\s+${SAYS}\b)`,
  'i',
);

// The merger's prompt calls the drafts' writers "analysts": "the analysts agree", "one
// analyst proposes", "both of the analysts". A plan's own analyst, who does data work, is not one.
const ANALYSTS = new RegExp(
  String.raw`(?<![\w-])(?:the|both|all|two|three|several|other)\s+(?:(?:two|three|other)\s+)?analysts\s+${SAYS}\b|(?<![\w-])(?:one|another|each|neither|either)\s+analyst\s+${SAYS}\b|(?<![\w-])(?:one|two|each|either|neither|both|all)\s+of\s+the\s+(?:(?:two|three)\s+)?analysts\b`,
  'i',
);

interface Family {
  /** The word that, used by the problem statement, makes the whole family honest. */
  word: RegExp;
  /** How the merger's prompt labels its drafts: looked for unless the problem uses the word. */
  labels: readonly RegExp[];
  /** The other phrases: not looked for either when the drafts merged use the word themselves. */
  phrases: readonly RegExp[];
}

const FAMILIES: readonly Family[] = [
  {
    word: /\bdraft(?:s|ed|ing)?\b/i,
    labels: [NUMBERED, LETTERED],
    phrases: [TOLD_APART, DRAFTS_SAY, A_DRAFT_SAYS],
  },
  { word: /\banalysts?\b/i, labels: [], phrases: [ANALYSTS] },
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
 * `drafts` are the drafts that were merged: where one of them uses a family's word, only
 * the family's labels are looked for.
 */
export const findDraftMentions = (
  answer: string,
  problemText: string,
  drafts: readonly string[],
): string[] => {
  const patterns = FAMILIES.filter((family) => !family.word.test(problemText)).flatMap((family) =>
    drafts.some((draft) => family.word.test(draft))
      ? family.labels
      : [...family.labels, ...family.phrases],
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
