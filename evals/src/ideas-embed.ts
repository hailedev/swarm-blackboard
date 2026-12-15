import { isoFromMs, type Result } from '@team/core';

import type { IdeasDesign } from './ideas-design';
import { ideasHash, problemAnswers } from './ideas-pools';
import { encodeDistances, type IdeasStore } from './ideas-store';

// The embedding stage of a measurement of idea pools (ADR-0022): every idea of a problem is
// embedded as "title. description", and the cosine distance between every two is kept. The
// distances are all that the grouping and the measures need, so they are what is written
// (a few hundred kilobytes a problem); the vectors are not kept, since they cost nothing to
// make again. A problem whose ideas have not changed since its distances were written is
// left alone.

/** What turns texts into vectors: an Ollama embedding model, or a scripted stand-in. */
export interface Embedder {
  model: string;
  /** The digest behind the model's tag, when the server gave one. */
  digest: string | null;
  embed(texts: readonly string[]): Promise<Result<number[][], string>>;
}

/** The cosine distance between any two of the vectors: 0 for the same direction, 2 for opposite. */
export const cosineDistances = (
  vectors: readonly (readonly number[])[],
): ((i: number, j: number) => number) => {
  const unit = vectors.map((vector) => {
    const length = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0));
    return length === 0 ? vector.map(() => 0) : vector.map((x) => x / length);
  });
  return (i, j) => {
    const a = unit[i] ?? [];
    const b = unit[j] ?? [];
    let dot = 0;
    for (let k = 0; k < a.length; k += 1) dot += (a[k] ?? 0) * (b[k] ?? 0);
    return Math.min(2, Math.max(0, 1 - dot));
  };
};

export interface EmbedTally {
  /** Problems whose distances were written now. */
  done: string[];
  /** Problems whose distances on disk are of the ideas as they stand. */
  onDisk: string[];
  /** Problems with no idea yet. */
  empty: string[];
  /** Problems that still have a slot to draw: embedded as they stand, and due again later. */
  unsettled: string[];
  /** Why the stage ended early, when it did. */
  failed: string | null;
}

export const runIdeasEmbed = async (
  options: { problemIds: readonly string[]; design: IdeasDesign },
  deps: { store: IdeasStore; embedder: Embedder; now(): number; log(line: string): void },
): Promise<EmbedTally> => {
  const tally: EmbedTally = { done: [], onDisk: [], empty: [], unsettled: [], failed: null };
  const draws = await deps.store.listDraws();
  for (const problemId of options.problemIds) {
    const answers = problemAnswers(
      options.design,
      draws.filter((d) => d.problemId === problemId),
    );
    if (answers.items.length === 0) {
      tally.empty.push(problemId);
      continue;
    }
    if (answers.openSlots.length > 0) tally.unsettled.push(problemId);
    const hash = ideasHash(answers.items);
    const prior = await deps.store.readDistances(problemId);
    if (prior?.ideasSha256 === hash && prior.embedder.model === deps.embedder.model) {
      tally.onDisk.push(problemId);
      continue;
    }
    const embedded = await deps.embedder.embed(answers.items.map((item) => item.text));
    if (!embedded.ok) {
      tally.failed = embedded.error;
      deps.log(`   ${problemId}: FAILED (${embedded.error})`);
      return tally;
    }
    const vectors = embedded.value;
    if (vectors.length !== answers.items.length) {
      tally.failed = `${String(vectors.length)} vectors for ${String(answers.items.length)} ideas`;
      deps.log(`   ${problemId}: FAILED (${tally.failed})`);
      return tally;
    }
    await deps.store.writeDistances({
      problemId,
      at: isoFromMs(deps.now()),
      embedder: { model: deps.embedder.model, digest: deps.embedder.digest },
      dimensions: vectors[0]?.length ?? 0,
      ideaIds: answers.items.map((item) => item.id),
      ideasSha256: hash,
      encoded: encodeDistances(vectors.length, cosineDistances(vectors)),
    });
    tally.done.push(problemId);
    deps.log(
      `   ${problemId}: ${String(vectors.length)} ideas embedded${answers.openSlots.length > 0 ? ` (${String(answers.openSlots.length)} slots still to draw)` : ''}`,
    );
  }
  return tally;
};
