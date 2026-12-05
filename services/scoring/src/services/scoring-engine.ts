export type QuestionOption = 'A' | 'B' | 'C' | 'D' | '';

export interface AnswerKeyQuestion {
  q: number; // 1..150
  correctOptions: string[]; // supports 1 or multiple correct options
  dropped: boolean;
}

export interface QuestionDeltaItem {
  q: number;
  response: string;
  marks: number;
  provisionalMarks?: number;
  outcome: 'CORRECT' | 'WRONG' | 'BLANK' | 'DROPPED';
  reason?: string;
}

export interface RawScoreResult {
  correctCount: number;
  wrongCount: number;
  blankCount: number;
  droppedCount: number;
  rawMarks: number;
  perQuestion: QuestionDeltaItem[];
}

export interface ShiftNormalisationStats {
  shiftId: string;
  count: number;
  mean: number;
  stdDev: number;
}

export interface OverallNormalisationStats {
  count: number;
  mean: number;
  stdDev: number;
}

export interface NormalisationSummary {
  overall: OverallNormalisationStats;
  shifts: Record<string, ShiftNormalisationStats>;
}

/**
 * Scores a candidate's 150 responses against a shift answer key:
 * - Dropped question: every candidate receives +1 regardless of blank/choice.
 * - Multi-correct question: any choice listed in `correctOptions` scores +1.
 * - Blank response: 0 marks.
 * - Incorrect non-blank response: -0.25 negative mark.
 */
export function scoreResponsesAgainstKey(
  responses: string[],
  keyQuestions: AnswerKeyQuestion[],
  previousPerQuestion?: QuestionDeltaItem[]
): RawScoreResult {
  let correctCount = 0;
  let wrongCount = 0;
  let blankCount = 0;
  let droppedCount = 0;
  let rawMarks = 0;

  const keyByQ = new Map(keyQuestions.map((k) => [k.q, k]));
  const prevByQ = new Map((previousPerQuestion || []).map((p) => [p.q, p]));
  const totalQ = Math.max(keyQuestions.length, 150);
  const perQuestion: QuestionDeltaItem[] = [];

  for (let q = 1; q <= totalQ; q++) {
    const rule = keyByQ.get(q);
    if (!rule) continue;

    const resp = (responses[q - 1] || '').trim().toUpperCase();
    let marks = 0;
    let outcome: QuestionDeltaItem['outcome'] = 'BLANK';

    if (rule.dropped) {
      marks = 1;
      droppedCount++;
      outcome = 'DROPPED';
    } else if (!resp) {
      marks = 0;
      blankCount++;
      outcome = 'BLANK';
    } else if (rule.correctOptions.map((o) => o.toUpperCase()).includes(resp)) {
      marks = 1;
      correctCount++;
      outcome = 'CORRECT';
    } else {
      marks = -0.25;
      wrongCount++;
      outcome = 'WRONG';
    }

    rawMarks += marks;
    const prev = prevByQ.get(q);
    const reason =
      prev && prev.marks !== marks
        ? `Q${q}: ${prev.outcome} (${prev.marks}) -> ${outcome} (${marks})`
        : undefined;

    perQuestion.push({
      q,
      response: resp,
      marks,
      ...(prev ? { provisionalMarks: prev.marks } : {}),
      outcome,
      ...(reason ? { reason } : {}),
    });
  }

  return {
    correctCount,
    wrongCount,
    blankCount,
    droppedCount,
    rawMarks: round2(rawMarks),
    perQuestion,
  };
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function meanAndStdDev(values: number[]): { count: number; mean: number; stdDev: number } {
  if (values.length === 0) return { count: 0, mean: 0, stdDev: 0 };
  const sum = values.reduce((acc, v) => acc + v, 0);
  const mean = sum / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return { count: values.length, mean, stdDev: Math.sqrt(variance) };
}

/**
 * Computes population mean and standard deviation per shift and across all shifts.
 */
export function computeNormalisationSummary(
  scoresByShift: Record<string, number[]>
): NormalisationSummary {
  const allValues: number[] = [];
  const shifts: Record<string, ShiftNormalisationStats> = {};

  for (const [shiftId, vals] of Object.entries(scoresByShift)) {
    allValues.push(...vals);
    const stats = meanAndStdDev(vals);
    shifts[shiftId] = { shiftId, ...stats };
  }

  return {
    overall: meanAndStdDev(allValues),
    shifts,
  };
}

/**
 * Spec normalisation formula:
 *   normalised = ((raw - shiftMean) / shiftStdDev) * overallStdDev + overallMean
 * rounded to 2 decimal places.
 * Edge guard: if a shift has 0 variance (e.g. single candidate in shift) or overall variance is 0,
 * return round2(raw) so division by zero never turns valid marks into NaN.
 */
export function computeNormalisedMark(
  rawMarks: number,
  shiftStats: ShiftNormalisationStats | undefined,
  overall: OverallNormalisationStats,
  shiftOffsetAdjustment = 0
): number {
  if (!shiftStats || shiftStats.stdDev === 0 || overall.stdDev === 0) {
    return round2(rawMarks + shiftOffsetAdjustment);
  }
  const z = (rawMarks - shiftStats.mean) / shiftStats.stdDev;
  return round2(z * overall.stdDev + overall.mean + shiftOffsetAdjustment);
}

export interface RankableCandidate {
  applicationId: string;
  userId: string;
  shiftId: string;
  rawMarks: number;
  normalisedMarks: number;
  wrongCount: number;
  dob: string; // YYYY-MM-DD
}

/**
 * Merit ordering:
 *   1. Highest normalised marks
 *   2. Fewer wrong answers
 *   3. Earlier date of birth (smaller YYYY-MM-DD comes first)
 *   4. Deterministic applicationId tie-break
 */
export function rankMeritCandidates<T extends RankableCandidate>(entries: T[]): Array<T & { rank: number }> {
  const sorted = [...entries].sort((a, b) => {
    if (b.normalisedMarks !== a.normalisedMarks) return b.normalisedMarks - a.normalisedMarks;
    if (a.wrongCount !== b.wrongCount) return a.wrongCount - b.wrongCount;
    const dobCmp = a.dob.localeCompare(b.dob);
    if (dobCmp !== 0) return dobCmp;
    return a.applicationId.localeCompare(b.applicationId);
  });
  return sorted.map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

export function buildDefaultKeyQuestions(
  pattern: Array<'A' | 'B' | 'C' | 'D'> = ['A', 'B', 'C', 'D']
): AnswerKeyQuestion[] {
  const list: AnswerKeyQuestion[] = [];
  for (let q = 1; q <= 150; q++) {
    list.push({
      q,
      correctOptions: [pattern[(q - 1) % pattern.length]],
      dropped: false,
    });
  }
  return list;
}
