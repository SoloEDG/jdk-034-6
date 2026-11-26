import type { CalibrationMeasurement, Contacts, Limb, Route } from '../../../shared/types';
import { body, limbs } from '../../limbs/lib/support';
import { holdAt } from '../../wall/lib/holds';
import { solveLinear, type LinearConstraint, type LinearProblem } from './lp';

export const CLIMBER_WEIGHT_N = 680;
export const DEFAULT_SENSOR_ERROR_N = 18;
export const FOLLOW_UP_LIMIT = 3;

const P = (i: number) => i;
const A = (i: number) => 4 + i;
const B = (i: number) => 8 + i;
const VARIABLE_COUNT = 12;
const TORQUE_SCALE = 0.01;

export interface ContactFrame {
  limb: Limb;
  holdId: string;
  x: number;
  y: number;
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  friction: number;
  capacity: number;
}

export interface ForceInfo {
  pressure: number;
  tangent: number;
  fx: number;
  fy: number;
  magnitude: number;
}

export interface LoadDistribution {
  pressures: Record<Limb, number>;
  vectors: Record<Limb, ForceInfo>;
  raw: number[];
}

export interface LoadRange {
  limb: Limb;
  holdId: string;
  min: number;
  max: number;
  width: number;
  center: number;
}

export interface CandidateScore {
  limb: Limb;
  holdId: string;
  currentWidth: number;
  worstWidth: number;
  worstReading: number;
  guaranteedReduction: number;
}

export interface Recommendation {
  limb: Limb;
  holdId: string;
  currentWidth: number;
  worstWidth: number;
  guaranteedReduction: number;
  candidates: CandidateScore[];
}

export interface ConflictReport {
  baseFeasible: boolean;
  measurementIds: string[];
}

export interface CalibrationAnalysis {
  feasible: boolean;
  baseFeasible: boolean;
  ranges: LoadRange[];
  balanced: LoadDistribution | null;
  minimum: LoadDistribution | null;
  maximum: LoadDistribution | null;
  hardest: Limb | null;
  recommendation: Recommendation | null;
  conflict: ConflictReport | null;
}

export function round1(value: number) {
  return Math.round(value * 10) / 10;
}

function vector(x: number, y: number) {
  const length = Math.hypot(x, y) || 1;
  return { x: x / length, y: y / length };
}

export function contactFrames(route: Route, contacts: Contacts): ContactFrame[] {
  const center = body(route, contacts);
  return limbs.map((limb) => {
    const hold = holdAt(route, contacts[limb]);
    const angle = hold.angle * Math.PI / 180 * 0.82;
    const normal = vector(Math.sin(angle), -Math.cos(angle));
    const tangent = { x: -normal.y, y: normal.x };
    const friction = hold.kind === 'jug' ? 0.62
      : hold.kind === 'step' ? 0.5
        : hold.kind === 'edge' ? 0.34 : 0.18;
    const capacity = hold.kind === 'jug' ? 780
      : hold.kind === 'step' ? 680
        : hold.kind === 'edge' ? 610 : 470;
    return {
      limb,
      holdId: hold.id,
      x: hold.x - center.x,
      y: hold.y - center.y,
      nx: normal.x,
      ny: normal.y,
      tx: tangent.x,
      ty: tangent.y,
      friction,
      capacity,
    };
  });
}

function torqueCoefficient(frame: ContactFrame, fx: number, fy: number) {
  return (frame.x * fy - frame.y * fx) * TORQUE_SCALE;
}

export function measurementConstraints(items: CalibrationMeasurement[]): LinearConstraint[] {
  const constraints: LinearConstraint[] = [];
  for (const measurement of items) {
    if (measurement.kind === 'total') {
      const center = Number(measurement.value);
      const error = Math.max(0, Number(measurement.error ?? DEFAULT_SENSOR_ERROR_N));
      if (!Number.isFinite(center)) continue;
      const low = center - error;
      const high = center + error;
      const sum = Array.from({ length: VARIABLE_COUNT }, (_, i) => i < 4 ? 1 : 0);
      constraints.push({ coeffs: sum, op: '<=', rhs: high });
      constraints.push({ coeffs: sum.map(v => -v), op: '<=', rhs: -low });
    } else if (measurement.kind === 'difference') {
      const center = Number(measurement.value);
      const error = Math.max(0, Number(measurement.error ?? DEFAULT_SENSOR_ERROR_N));
      if (!Number.isFinite(center)) continue;
      const coeffs = new Array<number>(VARIABLE_COUNT).fill(0);
      limbs.forEach((limb, i) => { coeffs[i] = limb.startsWith('l') ? 1 : -1; });
      constraints.push({ coeffs: [...coeffs], op: '<=', rhs: center + error });
      constraints.push({ coeffs: coeffs.map(v => -v), op: '<=', rhs: -(center - error) });
    } else if (measurement.limb) {
      const i = limbs.indexOf(measurement.limb);
      const low = Number(measurement.low);
      const high = Number(measurement.high);
      if (i < 0 || !Number.isFinite(low) || !Number.isFinite(high) || low > high) continue;
      const upper = new Array<number>(VARIABLE_COUNT).fill(0);
      upper[P(i)] = 1;
      constraints.push({ coeffs: upper, op: '<=', rhs: high });
      const lower = new Array<number>(VARIABLE_COUNT).fill(0);
      lower[P(i)] = -1;
      constraints.push({ coeffs: lower, op: '<=', rhs: -low });
    }
  }
  return constraints;
}

export function buildProblem(frames: ContactFrame[], measurements: CalibrationMeasurement[] = []): LinearProblem {
  const constraints: LinearConstraint[] = [];

  const fx = new Array<number>(VARIABLE_COUNT).fill(0);
  const fy = new Array<number>(VARIABLE_COUNT).fill(0);
  const torque = new Array<number>(VARIABLE_COUNT).fill(0);

  frames.forEach((frame, i) => {
    fx[P(i)] = frame.nx;
    fx[A(i)] = frame.tx;
    fx[B(i)] = -frame.tx;

    fy[P(i)] = frame.ny;
    fy[A(i)] = frame.ty;
    fy[B(i)] = -frame.ty;

    torque[P(i)] = torqueCoefficient(frame, frame.nx, frame.ny);
    torque[A(i)] = torqueCoefficient(frame, frame.tx, frame.ty);
    torque[B(i)] = -torqueCoefficient(frame, frame.tx, frame.ty);

    const capacity = new Array<number>(VARIABLE_COUNT).fill(0);
    capacity[P(i)] = 1;
    constraints.push({ coeffs: capacity, op: '<=', rhs: frame.capacity });

    const upperFriction = new Array<number>(VARIABLE_COUNT).fill(0);
    upperFriction[P(i)] = -frame.friction;
    upperFriction[A(i)] = 1;
    upperFriction[B(i)] = -1;
    constraints.push({ coeffs: upperFriction, op: '<=', rhs: 0 });

    const lowerFriction = new Array<number>(VARIABLE_COUNT).fill(0);
    lowerFriction[P(i)] = -frame.friction;
    lowerFriction[A(i)] = -1;
    lowerFriction[B(i)] = 1;
    constraints.push({ coeffs: lowerFriction, op: '<=', rhs: 0 });
  });

  constraints.push({ coeffs: fx, op: '=', rhs: 0 });
  constraints.push({ coeffs: fy, op: '=', rhs: -CLIMBER_WEIGHT_N });
  constraints.push({ coeffs: torque, op: '=', rhs: 0 });
  constraints.push(...measurementConstraints(measurements));

  return { variableCount: VARIABLE_COUNT, maximize: new Array(VARIABLE_COUNT).fill(0), constraints };
}

function optimizePressure(frames: ContactFrame[], measurements: CalibrationMeasurement[], index: number, sense: 'min' | 'max') {
  const objective = new Array<number>(VARIABLE_COUNT).fill(0);
  objective[P(index)] = sense === 'max' ? 1 : -1;
  const result = solveLinear({ ...buildProblem(frames, measurements), maximize: objective });
  if (!result.feasible || result.optimum === null) return null;
  const value = sense === 'max' ? result.optimum : -result.optimum;
  return { value: Math.max(0, value), x: result.x };
}

export function pressureBounds(
  route: Route,
  contacts: Contacts,
  measurements: CalibrationMeasurement[],
  limb: Limb,
): { min: number; max: number } | null {
  const frames = contactFrames(route, contacts);
  const index = limbs.indexOf(limb);
  const min = optimizePressure(frames, measurements, index, 'min');
  const max = optimizePressure(frames, measurements, index, 'max');
  if (!min || !max) return null;
  return { min: Math.min(min.value, max.value), max: Math.max(min.value, max.value) };
}

export function distributionFromX(frames: ContactFrame[], x: number[]): LoadDistribution {
  const pressures = {} as Record<Limb, number>;
  const vectors = {} as Record<Limb, ForceInfo>;
  limbs.forEach((limb, i) => {
    const frame = frames[i];
    const pressure = Math.max(0, x[P(i)] ?? 0);
    const tangent = Math.max(0, x[A(i)] ?? 0) - Math.max(0, x[B(i)] ?? 0);
    const fx = frame.nx * pressure + frame.tx * tangent;
    const fy = frame.ny * pressure + frame.ty * tangent;
    pressures[limb] = round1(pressure);
    vectors[limb] = {
      pressure: round1(pressure),
      tangent: round1(tangent),
      fx: round1(fx),
      fy: round1(fy),
      magnitude: round1(Math.hypot(fx, fy)),
    };
  });
  return { pressures, vectors, raw: [...x] };
}

function averageDistributions(frames: ContactFrame[], solutions: number[][]): LoadDistribution | null {
  if (!solutions.length) return null;
  const average = new Array<number>(VARIABLE_COUNT).fill(0);
  solutions.forEach(x => x.forEach((value, i) => { average[i] += value / solutions.length; }));
  return distributionFromX(frames, average);
}

export function computeRanges(
  route: Route,
  contacts: Contacts,
  measurements: CalibrationMeasurement[],
): { ranges: LoadRange[]; solutions: number[][]; feasible: boolean } {
  const frames = contactFrames(route, contacts);
  const ranges: LoadRange[] = [];
  const solutions: number[][] = [];
  let feasible = true;

  limbs.forEach((limb, i) => {
    const minResult = optimizePressure(frames, measurements, i, 'min');
    const maxResult = optimizePressure(frames, measurements, i, 'max');
    if (!minResult || !maxResult) {
      feasible = false;
      return;
    }
    solutions.push(minResult.x, maxResult.x);
    let min = Math.min(minResult.value, maxResult.value);
    let max = Math.max(minResult.value, maxResult.value);
    if (max - min < 0.2) {
      const center = (min + max) / 2;
      min = center;
      max = center;
    }
    ranges.push({
      limb,
      holdId: frames[i].holdId,
      min: round1(min),
      max: round1(max),
      width: round1(Math.max(0, max - min)),
      center: round1((min + max) / 2),
    });
  });

  return { ranges, solutions, feasible };
}

export function findConflict(
  route: Route,
  contacts: Contacts,
  measurements: CalibrationMeasurement[],
): ConflictReport | null {
  const frames = contactFrames(route, contacts);
  const base = solveLinear(buildProblem(frames, []));
  if (!base.feasible) return { baseFeasible: false, measurementIds: [] };

  const valid = measurements.filter(m => {
    if (m.kind === 'local') {
      const low = Number(m.low);
      const high = Number(m.high);
      return Number.isFinite(low) && Number.isFinite(high) && low <= high;
    }
    return Number.isFinite(Number(m.value));
  });

  const full = solveLinear(buildProblem(frames, valid));
  if (full.feasible) return null;

  const lastId = valid[valid.length - 1]?.id;
  for (let size = 1; size <= valid.length; size += 1) {
    const candidates: string[][] = [];
    const combo: number[] = [];
    function enumerate(start: number) {
      if (combo.length === size) {
        candidates.push(combo.map(i => valid[i].id));
        return;
      }
      for (let i = start; i < valid.length; i += 1) {
        combo.push(i);
        enumerate(i + 1);
        combo.pop();
      }
    }
    enumerate(0);

    const ranked = candidates.sort((a, b) => Number(b.includes(lastId ?? '')) - Number(a.includes(lastId ?? '')));
    for (const ids of ranked) {
      const subset = valid.filter(m => ids.includes(m.id));
      if (!solveLinear(buildProblem(frames, subset)).feasible) {
        return { baseFeasible: true, measurementIds: ids };
      }
    }
  }
  return { baseFeasible: true, measurementIds: valid.map(m => m.id) };
}

function evaluateCandidate(
  route: Route,
  contacts: Contacts,
  measurements: CalibrationMeasurement[],
  hardest: LoadRange,
  candidateIndex: number,
  error: number,
): CandidateScore | null {
  const candidateLimb = limbs[candidateIndex];
  const frames = contactFrames(route, contacts);
  const base = buildProblem(frames, measurements);
  const block = base.variableCount;

  // Duplicate the feasible system into x (high target endpoint) and y (low
  // target endpoint). They can be outcomes of one noisy reading exactly when
  // |p_j(x) - p_j(y)| <= 2 error. Maximizing p_h(x)-p_h(y) therefore gives
  // the worst-case remaining target width over all possible readings/errors.
  const constraints: LinearConstraint[] = [];
  for (const constraint of base.constraints) {
    constraints.push({ ...constraint, coeffs: [...constraint.coeffs, ...new Array<number>(block).fill(0)] });
    constraints.push({ ...constraint, coeffs: [...new Array<number>(block).fill(0), ...constraint.coeffs] });
  }
  const compatiblePositive = new Array<number>(block * 2).fill(0);
  compatiblePositive[P(candidateIndex)] = 1;
  compatiblePositive[block + P(candidateIndex)] = -1;
  constraints.push({ coeffs: compatiblePositive, op: '<=', rhs: error * 2 });
  constraints.push({ coeffs: compatiblePositive.map(value => -value), op: '<=', rhs: error * 2 });

  const objective = new Array<number>(block * 2).fill(0);
  objective[P(limbs.indexOf(hardest.limb))] = 1;
  objective[block + P(limbs.indexOf(hardest.limb))] = -1;

  const result = solveLinear({ variableCount: block * 2, maximize: objective, constraints });
  if (!result.feasible || result.optimum === null || !Number.isFinite(result.optimum)) return null;

  const worstWidth = Math.max(0, result.optimum);
  const pressureX = result.x[P(candidateIndex)] ?? 0;
  const pressureY = result.x[block + P(candidateIndex)] ?? 0;
  const worstReading = (pressureX + pressureY) / 2;

  return {
    limb: candidateLimb,
    holdId: contacts[candidateLimb],
    currentWidth: hardest.width,
    worstWidth: round1(worstWidth),
    worstReading: round1(Math.max(0, worstReading)),
    guaranteedReduction: round1(Math.max(0, hardest.width - worstWidth)),
  };
}

export function recommendMeasurement(
  route: Route,
  contacts: Contacts,
  measurements: CalibrationMeasurement[],
  ranges: LoadRange[],
  error = DEFAULT_SENSOR_ERROR_N,
): Recommendation | null {
  if (!ranges.length) return null;
  const hardest = [...ranges].sort((a, b) => b.width - a.width || limbs.indexOf(a.limb) - limbs.indexOf(b.limb))[0];
  if (!hardest || hardest.width <= error * 2 + 1) return null;

  const candidates = limbs
    .map((_, i) => evaluateCandidate(route, contacts, measurements, hardest, i, error))
    .filter((item): item is CandidateScore => item !== null)
    .sort((a, b) => a.worstWidth - b.worstWidth
      || limbs.indexOf(a.limb) - limbs.indexOf(b.limb));
  if (!candidates.length) return null;
  const best = candidates[0];
  return {
    limb: best.limb,
    holdId: best.holdId,
    currentWidth: hardest.width,
    worstWidth: best.worstWidth,
    guaranteedReduction: best.guaranteedReduction,
    candidates,
  };
}

export function analyzeCalibration(
  route: Route,
  contacts: Contacts,
  measurements: CalibrationMeasurement[],
  sensorError = DEFAULT_SENSOR_ERROR_N,
): CalibrationAnalysis {
  const frames = contactFrames(route, contacts);
  const baseFeasible = solveLinear(buildProblem(frames, [])).feasible;
  const computed = computeRanges(route, contacts, measurements);

  if (!baseFeasible || !computed.feasible) {
    const conflict = findConflict(route, contacts, measurements);
    return {
      feasible: false,
      baseFeasible,
      ranges: [],
      balanced: null,
      minimum: null,
      maximum: null,
      hardest: null,
      recommendation: null,
      conflict,
    };
  }

  const balanced = averageDistributions(frames, computed.solutions);
  const hardest = [...computed.ranges].sort((a, b) => b.width - a.width)[0]?.limb ?? null;
  let minimum: LoadDistribution | null = null;
  let maximum: LoadDistribution | null = null;
  if (hardest) {
    const index = limbs.indexOf(hardest);
    const minResult = optimizePressure(frames, measurements, index, 'min');
    const maxResult = optimizePressure(frames, measurements, index, 'max');
    if (minResult) minimum = distributionFromX(frames, minResult.x);
    if (maxResult) maximum = distributionFromX(frames, maxResult.x);
  }
  const recommendation = recommendMeasurement(route, contacts, measurements, computed.ranges, sensorError);

  return {
    feasible: true,
    baseFeasible,
    ranges: computed.ranges,
    balanced,
    minimum,
    maximum,
    hardest,
    recommendation,
    conflict: null,
  };
}

export function createTruth(route: Route, contacts: Contacts): LoadDistribution | null {
  const frames = contactFrames(route, contacts);
  const computed = computeRanges(route, contacts, []);
  if (!computed.feasible) return null;
  return averageDistributions(frames, computed.solutions);
}

export function defaultMeasurements(truth: LoadDistribution): CalibrationMeasurement[] {
  const total = limbs.reduce((sum, limb) => sum + truth.pressures[limb], 0);
  const left = limbs.filter(l => l.startsWith('l')).reduce((sum, l) => sum + truth.pressures[l], 0);
  const right = total - left;
  return [
    {
      id: 'baseline-total',
      kind: 'total',
      origin: 'baseline',
      value: round1(total),
      error: 32,
    },
    {
      id: 'baseline-difference',
      kind: 'difference',
      origin: 'baseline',
      value: round1(left - right),
      error: 26,
    },
  ];
}
