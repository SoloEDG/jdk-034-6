export type Limb = 'lh' | 'rh' | 'lf' | 'rf';
export type Contacts = Record<Limb, string>;
export type HoldKind = 'jug' | 'edge' | 'slope' | 'step';

export interface Point {
  x: number;
  y: number;
}

export interface Hold extends Point {
  id: string;
  kind: HoldKind;
  angle: number;
}

export interface Route {
  id: string;
  name: string;
  grade: string;
  color: string;
  tilt: number;
  energy: number;
  start: Contacts;
  finish: string;
  holds: Hold[];
}

export interface Move {
  limb: Limb;
  target: string;
}

export interface Balance {
  margin: number;
  span: number;
}

export type Failure = 'reach' | 'support' | 'energy';

export interface Preview {
  move: Move;
  next: Contacts;
  cost: number;
  distance: number;
  reach: number;
  support: Balance;
  landing: Balance;
  failure: Failure | null;
}

export interface MoveRecord extends Preview {
  before: Contacts;
  energyBefore: number;
  energyAfter: number;
  calibration?: CalibrationBasis;
}

export type CalibrationMeasurementKind = 'total' | 'difference' | 'local';

export interface CalibrationMeasurement {
  id: string;
  kind: CalibrationMeasurementKind;
  origin: 'baseline' | 'followup';
  /** Center reading for total pressure or left-minus-right difference. */
  value?: number;
  /** Symmetric instrument error for value readings. */
  error?: number;
  limb?: Limb;
  /** Inclusive local sensor interval, in N. */
  low?: number;
  high?: number;
}

export interface CalibrationLoad {
  limb: Limb;
  holdId: string;
  min: number;
  max: number;
  selected: number;
  fx: number;
  fy: number;
}

export interface CalibrationBasis {
  schema: 'crux-calibration-v1';
  at: number;
  routeId: string;
  contacts: Contacts;
  scheme: 'balanced' | 'minimum' | 'maximum';
  measurements: CalibrationMeasurement[];
  loads: CalibrationLoad[];
  hardest: Limb | null;
  followUpsUsed: number;
  followUpLimit: number;
}

export interface Attempt {
  id: string;
  routeId: string;
  result: 'success' | 'fall';
  moves: MoveRecord[];
  at: number;
  calibration?: CalibrationBasis;
}
