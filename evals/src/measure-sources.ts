import type { ScoreTarget } from './measure';
import { armsReferred } from './measure-design';
import {
  armRef,
  maxDrawsFor,
  refineArmOf,
  runsFor,
  sameArm,
  type Arm,
  type DesignRecord,
  type DraftRecord,
  type Manifest,
  type MeasuredAnswer,
  type MeasureStore,
  type ScoreRecord,
} from './measure-store';
import { draftArms, readAnyAnswer } from './strategies';

// Where an arm's answers are (ADR-0020). A measurement made from a design file scores and
// compares answers it did not make: the first rewrites inside the refine answers of an
// earlier measurement, and whole arms of the measurements it is shown beside. Those are
// read from the earlier measurement's own records and never written there. An arm is
// looked for in this measurement first, then in the ones beside it, the latest first.

/** A measurement as a stage reads it: what it is, and its records. */
export interface Measurement {
  manifest: Manifest;
  store: Pick<MeasureStore, 'readAnswer' | 'readDraft'>;
}

/** The arms a measurement has answers for: those it generated and the drafts they derive. */
export const armsWithAnswers = (manifest: Pick<Manifest, 'arms'>): Arm[] => {
  const all = [...draftArms(manifest.arms), ...manifest.arms];
  return all.filter((arm, i) => all.findIndex((a) => sameArm(a, arm)) === i);
};

/** The arm whose records hold a derived arm's text: the refine arm of a first rewrite. */
const holderOf = (arm: Arm): Arm => (arm.kind === 'rewrite1' ? refineArmOf(arm) : arm);

export interface Located<M extends { manifest: Manifest }> {
  measurement: M;
  /** Whether it is this measurement's own, not one shown beside it. */
  own: boolean;
  /** Answers per problem, as the measurement that made them counts. */
  runs: number;
}

/** Where an arm's answers are: this measurement, or else the latest one beside it that has them. */
export const locateArm = <M extends { manifest: Manifest }>(
  own: M,
  beside: readonly M[],
  arm: Arm,
): Located<M> | undefined => {
  const holder = holderOf(arm);
  for (const [index, measurement] of [own, ...[...beside].reverse()].entries()) {
    if (armsWithAnswers(measurement.manifest).some((a) => sameArm(a, holder))) {
      return { measurement, own: index === 0, runs: runsFor(measurement.manifest, holder) };
    }
  }
  return undefined;
};

/** `rewrite1:<writer>` for each refine arm a design asks the first rewrite of. */
export const firstRewriteArms = (record: Pick<DesignRecord, 'firstRewrites'>): Arm[] =>
  record.firstRewrites.flatMap((arm): Arm[] =>
    arm.kind === 'refine' ? [{ kind: 'rewrite1', writer: arm.writer, critic: arm.critic }] : [],
  );

/**
 * Why a design cannot be this measurement's, one line each: an arm it points at exists
 * nowhere, or one of its own arms has the name of an arm beside it, so a comparison could
 * not say which is meant.
 */
export const designProblems = (
  own: Pick<Manifest, 'arms'>,
  record: DesignRecord,
  beside: readonly { manifest: Manifest }[],
): string[] => {
  const problems: string[] = [];
  const ownArms = armsWithAnswers(own);
  for (const other of beside) {
    for (const arm of armsWithAnswers(other.manifest)) {
      if (ownArms.some((a) => sameArm(a, arm))) {
        problems.push(
          `${armRef(arm)} is an arm of "${other.manifest.label}" too: an arm of this measurement needs a name of its own`,
        );
      }
    }
  }
  const known = [...ownArms, ...beside.flatMap((other) => armsWithAnswers(other.manifest))];
  for (const arm of armsReferred(record)) {
    if (!known.some((a) => sameArm(a, holderOf(arm)))) {
      problems.push(
        `${armRef(arm)} is named by the design, and neither this measurement nor one beside it has ${arm.kind === 'rewrite1' ? `the arm ${armRef(holderOf(arm))}` : 'that arm'}`,
      );
    }
  }
  return problems;
};

/** An arm to score, read from wherever it was made. */
export const scoreTargetOf = (
  own: Measurement,
  beside: readonly Measurement[],
  arm: Arm,
): ScoreTarget | undefined => {
  const located = locateArm(own, beside, arm);
  if (located === undefined) return undefined;
  return {
    arm,
    runs: located.runs,
    read: (key) =>
      readAnyAnswer(
        located.measurement.store,
        key,
        key.arm.kind === 'draft'
          ? maxDrawsFor(located.measurement.manifest, key.arm.alias)
          : undefined,
      ),
  };
};

/** A measurement's records, loaded whole: what a report is rendered from. */
export interface LoadedMeasurement {
  manifest: Manifest;
  answers: readonly MeasuredAnswer[];
  scores: readonly ScoreRecord[];
  drafts: readonly DraftRecord[];
}
