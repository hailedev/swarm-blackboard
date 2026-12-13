import { describe, expect, it } from 'vitest';

import { findDraftMentions, MAX_MENTIONS_REPORTED } from './draft-mentions';

const PROBLEM = 'Design rate limiting for a public API. Constraints: five milliseconds.';

const mentions = (answer: string, problem = PROBLEM, drafts: string[] = []): string[] =>
  findDraftMentions(answer, problem, drafts);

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
    // The first false alarm of the ten-problem run: the teenagers' own drafts.
    'Third, the finished zine is scored by a volunteer panel, comparing a week-two draft with the final product.',
    'The rubric shows clear gains from draft to final.',
    'A stage-one draft goes to the sponsor, and the phase-three drafts to legal.',
    'Publish version two draft notes on the wiki.',
    // The second: the plan's own analyst.
    'Week one is data work done by the analyst and one engineer.',
    'In week one, the analyst and one engineer segment the per-step funnel by channel.',
    'The analysts on the growth team own the dashboard.',
    // A draft that is part of the plan, counted or ordered, says nothing.
    'Each draft is read aloud in week four.',
    'The drafts go on the wall.',
    'One draft policy per region goes to legal.',
    'The first draft was circulated in week two.',
    'Some drafts will need a second pass.',
  ])('leaves an honest sentence alone: %s', (sentence) => {
    expect(mentions(sentence)).toEqual([]);
  });

  it('looks only for the label where the merged drafts speak of drafts themselves', () => {
    const answer =
      'Both drafts are pinned to the wall. One of the drafts wins a prize. Draft 2 is right about the budget.';
    // Nothing in the drafts makes the word honest: every phrase is looked for.
    expect(mentions(answer, PROBLEM, ['Run a zine club.', 'Run a podcast club.'])).toEqual([
      'Both drafts are pinned to the wall.',
      'One of the drafts wins a prize.',
      'Draft 2 is right about the budget.',
    ]);
    // One of them has the teenagers drafting: only "Draft 2" still points at a source.
    for (const own of ['Teens bring a draft to week three.', 'Week three is drafting.']) {
      expect(mentions(answer, PROBLEM, ['Run a zine club.', own])).toEqual([
        'Draft 2 is right about the budget.',
      ]);
    }
    // The same for the analysts, which have no label.
    const analysts = 'The analysts agree on the figure.';
    expect(mentions(analysts, PROBLEM, ['Start with a pilot.'])).toEqual([analysts]);
    expect(mentions(analysts, PROBLEM, ['Two security analysts watch the alerts.'])).toEqual([]);
    // A word the problem statement uses exempts the label too.
    expect(mentions(answer, 'Review the draft policy.', [])).toEqual([]);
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
