import type { Attempt, CalibrationBasis, MoveRecord } from '../../../shared/types';

const key = 'crux-jdk034-attempts-v1';

function calibrationShape(value: unknown): value is CalibrationBasis {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<CalibrationBasis>;
  return item.schema === 'crux-calibration-v1'
    && typeof item.at === 'number'
    && Boolean(item.contacts)
    && Array.isArray(item.measurements)
    && Array.isArray(item.loads);
}

function recordShape(item: MoveRecord) {
  return item && item.before && item.next && item.move && item.support && item.landing
    && Number.isFinite(item.energyAfter) && Number.isFinite(item.energyBefore)
    && (item.calibration === undefined || calibrationShape(item.calibration));
}

export function readAttempts(storage: Storage): Attempt[] {
  try {
    const raw = JSON.parse(storage.getItem(key) ?? '[]') as Attempt[];
    if (!Array.isArray(raw)) return [];
    return raw.filter((item: Attempt) => item && typeof item.id === 'string' && typeof item.routeId === 'string'
      && (item.result === 'success' || item.result === 'fall') && Number.isFinite(item.at)
      && Array.isArray(item.moves) && item.moves.length > 0 && item.moves.every(recordShape)
      && (item.calibration === undefined || calibrationShape(item.calibration))).slice(0, 30);
  } catch {
    return [];
  }
}

export function saveAttempts(storage: Storage, attempts: Attempt[]) {
  try {
    storage.setItem(key, JSON.stringify(attempts));
    return true;
  } catch {
    return false;
  }
}
