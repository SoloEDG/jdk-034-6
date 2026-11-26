<script setup lang="ts">
import { FileCheck2 } from 'lucide-vue-next';
import type { CalibrationBasis } from '../../../shared/types';
import { limbNames } from '../../limbs';

defineProps<{ basis: CalibrationBasis }>();

function label(basis: CalibrationBasis, measurement: CalibrationBasis['measurements'][number]) {
  if (measurement.kind === 'total') return `总压力 ${measurement.value}±${measurement.error ?? 0}N`;
  if (measurement.kind === 'difference') return `左右差值 ${measurement.value}±${measurement.error ?? 0}N`;
  const limb = measurement.limb ?? 'rh';
  return `${limbNames[limb]} ${basis.contacts[limb]}点 ${measurement.low}–${measurement.high}N`;
}

const schemeName = { balanced: '均衡分担', minimum: '最难点下限', maximum: '最难点上限' } as const;
</script>

<template>
  <section class="calibration-evidence" data-testid="calibration-evidence" aria-label="标定测量依据">
    <h3><FileCheck2 :size="15" /> 测量依据 · {{ schemeName[basis.scheme] }}</h3>
    <ul>
      <li v-for="measurement in basis.measurements" :key="measurement.id">{{ label(basis, measurement) }}</li>
    </ul>
    <div class="evidence-loads">
      <span v-for="load in basis.loads" :key="load.limb">
        <b>{{ limbNames[load.limb] }}</b>
        <em>{{ Math.round(load.selected) }}N</em>
        <small>可行 {{ load.min }}–{{ load.max }}N</small>
      </span>
    </div>
    <p class="evidence-meta">补测 {{ basis.followUpsUsed }}/{{ basis.followUpLimit }} 次 · 时间 {{ new Date(basis.at).toLocaleString('zh-CN') }}</p>
  </section>
</template>

<style scoped>
.calibration-evidence { margin: 10px 0 4px; padding: 10px; border: 1px solid #4b6356; border-radius: 6px; background: #172b25; }
.calibration-evidence h3 { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; font-size: 13px; color: #ffe08a; }
.calibration-evidence ul { margin: 0; padding-left: 16px; display: grid; gap: 3px; color: #c7d6c6; font-size: 11px; line-height: 1.45; }
.evidence-loads { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 9px; }
.evidence-loads span { display: grid; grid-template-columns: auto 1fr; gap: 1px 7px; padding: 6px; border-radius: 5px; background: #243a31; font-size: 11px; }
.evidence-loads b { color: #eef5e7; }
.evidence-loads em { grid-column: 2; font-style: normal; font-weight: 800; color: #bfe0a6; }
.evidence-loads small { grid-column: 1 / -1; color: #9fb4a4; }
.evidence-meta { margin: 8px 0 0; color: #8fa696; font-size: 10px; }
</style>
