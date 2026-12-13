import { describe, expect, it } from 'vitest';

import { findDraftMentions, MAX_MENTIONS_REPORTED } from './draft-mentions';

const PROBLEM = 'Design rate limiting for a public API. Constraints: five milliseconds.';

const mentions = (answer: string, problem = PROBLEM): string[] =>
  findDraftMentions(answer, problem);

describe('findDraftMentions', () => {
  it('finds the two merges of the tuning rounds that named their drafts', () => {
    expect(
      mentions(
        'Use a token bucket. While the Sliding Window Log (Drafts 1 and 2) is often cited, it stores every timestamp.',
      ),
    ).toEqual([
      'While the Sliding Window Log (Drafts 1 and 2) is often cited, it stores every timestamp.',
    ]);
    expect(
      mentions(
        'Neither draft’s four-week timeline is realistic, and Draft 2’s idea of bulk-importing hashes conflicts with the hook.',
      ),
    ).toHaveLength(1);
  });

  it.each([
    'Draft 3 gets the burst size right.',
    'As draft B argues, the limit belongs at the edge.',
    'Both drafts put the counter in Redis.',
    'One of the drafts proposes a fixed window.',
    'All three drafts agree on a twelve-week plan.',
    'The other draft is nearer the mark.',
    'The drafts disagree on the budget.',
    "The drafts' timelines differ by four weeks.",
    'The second draft proposes a pilot in one school.',
    'The first draft’s figure of $500 does not add up.',
    'The analysts agree that the pilot comes first.',
    'One analyst proposes a pilot in one school.',
  ])('finds: %s', (sentence) => {
    expect(mentions(`Use a token bucket. ${sentence} Roll out in three stages.`)).toEqual([
      sentence,
    ]);
  });

  it.each([
    'The RateLimit headers follow the current IETF draft.',
    'Legal should draft a policy for the retention of logs by week 2.',
    'Circulate a first draft of the runbook to the three engineers in week 1.',
    'The draft policy goes to the works council for comment.',
    'Draft the announcement before the pilot starts.',
    'A security analyst reviews the alerts each morning.',
    'This is the considered answer: start with a pilot.',
  ])('leaves an honest sentence alone: %s', (sentence) => {
    expect(mentions(sentence)).toEqual([]);
  });

  it('does not look for a family whose word the problem itself uses', () => {
    const answer = 'Both drafts go to legal. The analysts agree on the figure.';
    expect(mentions(answer, 'Review the two drafts of the policy.')).toEqual([
      'The analysts agree on the figure.',
    ]);
    expect(mentions(answer, 'The analysts need the logs for 90 days.')).toEqual([
      'Both drafts go to legal.',
    ]);
  });

  it('reads every paragraph, gives each sentence once, clipped, and five at most', () => {
    const long = `Draft 1 ${'is long '.repeat(60)}indeed.`;
    const found = mentions(
      [
        'Draft 1 is right. Draft 1 is right.',
        long,
        'Draft 2 is wrong.\nDraft 3 is short.',
        'Both drafts agree. Neither draft says why. The drafts differ.',
      ].join('\n\n'),
    );
    expect(found).toHaveLength(MAX_MENTIONS_REPORTED);
    expect(found[0]).toBe('Draft 1 is right.');
    expect(found[1]).toHaveLength(240);
    expect(found[1]?.endsWith('…')).toBe(true);
    expect(found.slice(2)).toEqual([
      'Draft 2 is wrong.',
      'Draft 3 is short.',
      'Both drafts agree.',
    ]);
  });
});
