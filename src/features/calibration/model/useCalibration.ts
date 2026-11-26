import { computed, ref, type Ref } from 'vue';
import type { CalibrationBasis, CalibrationMeasurement, Contacts, Limb, Route } from '../../../shared/types';
import { limbs } from '../../limbs/lib/support';
import {
  analyzeCalibration,
  createTruth,
  defaultMeasurements,
  FOLLOW_UP_LIMIT,
  DEFAULT_SENSOR_ERROR_N,
  type CalibrationAnalysis,
  type LoadDistribution,
} from '../lib/calibrate';

export type CalibrationScheme = CalibrationBasis['scheme'];

export interface MeasurementDraft {
  kind: CalibrationMeasurement['kind'];
  value?: number;
  limb?: Limb;
  low?: number;
  high?: number;
}

export function useCalibration(route: Ref<Route>, contacts: Ref<Contacts>) {
  const stationOpen = ref(false);
  const sensorError = ref(DEFAULT_SENSOR_ERROR_N);
  const followUpLimit = FOLLOW_UP_LIMIT;
  const followUpsUsed = ref(0);
  const measurements = ref<CalibrationMeasurement[]>([]);
  const truth = ref<LoadDistribution | null>(null);
  const applied = ref<CalibrationBasis | null>(null);
  const capturedSignature = ref('');
  let sequence = 0;

  const poseSignature = computed(() => route.value.id + ':' + limbs.map(limb => contacts.value[limb]).join('|'));
  const analysis = computed<CalibrationAnalysis>(() =>
    analyzeCalibration(route.value, contacts.value, measurements.value, sensorError.value));

  function newId(prefix: string) {
    sequence += 1;
    return `${prefix}-${Date.now().toString(36)}-${sequence}`;
  }

  function captureDraft() {
    const nextTruth = createTruth(route.value, contacts.value);
    truth.value = nextTruth;
    measurements.value = nextTruth ? defaultMeasurements(nextTruth) : [];
    sensorError.value = DEFAULT_SENSOR_ERROR_N;
    followUpsUsed.value = 0;
    capturedSignature.value = poseSignature.value;
  }

  function openStation() {
    if (capturedSignature.value !== poseSignature.value || !truth.value) captureDraft();
    stationOpen.value = true;
  }

  function closeStation() {
    stationOpen.value = false;
  }

  function commitMeasurement(measurement: CalibrationMeasurement) {
    measurements.value = [...measurements.value, measurement];
    followUpsUsed.value += 1;
  }

  function addDraft(draft: MeasurementDraft): { ok: boolean; message?: string } {
    if (followUpsUsed.value >= followUpLimit) {
      return { ok: false, message: `补测次数已用完（上限 ${followUpLimit} 次）` };
    }

    if (draft.kind === 'local') {
      if (!draft.limb || !limbs.includes(draft.limb)) return { ok: false, message: '请选择测量位置' };
      const low = Number(draft.low);
      const high = Number(draft.high);
      if (!Number.isFinite(low) || !Number.isFinite(high)) return { ok: false, message: '请输入有效的传感器区间' };
      if (low < 0 || high < 0) return { ok: false, message: '压力区间不能为负' };
      if (low > high) return { ok: false, message: '区间下限不能大于上限' };
      commitMeasurement({
        id: newId('local'),
        kind: 'local',
        origin: 'followup',
        limb: draft.limb,
        low: Math.round(low * 10) / 10,
        high: Math.round(high * 10) / 10,
      });
      return { ok: true };
    }

    const value = Number(draft.value);
    if (!Number.isFinite(value)) return { ok: false, message: '请输入有效读数' };
    if (draft.kind === 'total' && value < 0) return { ok: false, message: '总压力不能为负' };
    if (!Number.isFinite(sensorError.value) || sensorError.value < 0) {
      return { ok: false, message: '读数误差必须是非负数' };
    }
    commitMeasurement({
      id: newId(draft.kind),
      kind: draft.kind,
      origin: 'followup',
      value: Math.round(value * 10) / 10,
      error: Math.max(0, Math.round(sensorError.value * 10) / 10),
    });
    return { ok: true };
  }

  function simulateRecommended(adverse = false): { ok: boolean; message?: string; limb?: Limb } {
    if (followUpsUsed.value >= followUpLimit) {
      return { ok: false, message: `补测次数已用完（上限 ${followUpLimit} 次）` };
    }
    const recommendation = analysis.value.recommendation;
    if (!recommendation) return { ok: false, message: '当前范围已足够窄，暂不需要补测' };
    const limb = recommendation.limb;

    if (adverse) {
      const candidate = recommendation.candidates.find(item => item.limb === limb) ?? recommendation.candidates[0];
      const center = candidate.worstReading;
      commitMeasurement({
        id: newId('worst'),
        kind: 'local',
        origin: 'followup',
        limb,
        low: Math.round((center - sensorError.value) * 10) / 10,
        high: Math.round((center + sensorError.value) * 10) / 10,
      });
      return { ok: true, limb };
    }

    if (!truth.value) truth.value = createTruth(route.value, contacts.value);
    const truePressure = truth.value?.pressures[limb];
    if (truePressure === undefined) return { ok: false, message: '当前姿态没有可模拟的真值' };
    const actualError = (Math.random() * 2 - 1) * sensorError.value;
    const reading = Math.max(0, truePressure + actualError);
    commitMeasurement({
      id: newId('sim'),
      kind: 'local',
      origin: 'followup',
      limb,
      low: Math.round((reading - sensorError.value) * 10) / 10,
      high: Math.round((reading + sensorError.value) * 10) / 10,
    });
    return { ok: true, limb };
  }

  function removeMeasurement(id: string) {
    measurements.value = measurements.value.filter(item => item.id !== id);
  }

  function applyCalibration(scheme: CalibrationScheme): CalibrationBasis | null {
    const current = analysis.value;
    const distribution = scheme === 'minimum' ? current.minimum
      : scheme === 'maximum' ? current.maximum : current.balanced;
    if (!current.feasible || !distribution || !current.ranges.length) return null;

    const basis: CalibrationBasis = {
      schema: 'crux-calibration-v1',
      at: Date.now(),
      routeId: route.value.id,
      contacts: { ...contacts.value },
      scheme,
      measurements: measurements.value.map(item => ({ ...item })),
      loads: current.ranges.map(range => {
        const vector = distribution.vectors[range.limb];
        return {
          limb: range.limb,
          holdId: range.holdId,
          min: range.min,
          max: range.max,
          selected: vector.pressure,
          fx: vector.fx,
          fy: vector.fy,
        };
      }),
      hardest: current.hardest,
      followUpsUsed: followUpsUsed.value,
      followUpLimit,
    };
    applied.value = basis;
    stationOpen.value = false;
    return basis;
  }

  function consumeApplied(): CalibrationBasis | null {
    const basis = applied.value;
    applied.value = null;
    return basis;
  }

  return {
    stationOpen,
    sensorError,
    followUpLimit,
    followUpsUsed,
    measurements,
    truth,
    applied,
    analysis,
    captureDraft,
    openStation,
    closeStation,
    addDraft,
    simulateRecommended,
    removeMeasurement,
    applyCalibration,
    consumeApplied,
    clearApplied: () => { applied.value = null; },
  };
}

export type CalibrationController = ReturnType<typeof useCalibration>;
