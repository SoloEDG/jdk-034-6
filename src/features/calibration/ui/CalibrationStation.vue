<script setup lang="ts">
import { computed, ref } from 'vue';
import { AlertTriangle, CheckCircle2, Lightbulb, Plus, RotateCcw, Sparkles, X } from 'lucide-vue-next';
import type { CalibrationMeasurement, Contacts, Limb, Route } from '../../../shared/types';
import { ClimberPose, limbNames, limbs, limbTags } from '../../limbs';
import { WallBoard } from '../../wall';
import type { CalibrationAnalysis } from '../lib/calibrate';
import LoadOverlay from './LoadOverlay.vue';

const props = defineProps<{
  open: boolean;
  route: Route;
  contacts: Contacts;
  analysis: CalibrationAnalysis;
  measurements: CalibrationMeasurement[];
  sensorError: number;
  followUpsUsed: number;
  followUpLimit: number;
  actionLocked?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  reset: [];
  add: [draft: { kind: CalibrationMeasurement['kind']; value?: number; limb?: Limb; low?: number; high?: number }];
  remove: [id: string];
  simulate: [adverse: boolean];
  apply: [scheme: 'balanced' | 'minimum' | 'maximum'];
  'update:sensorError': [value: number];
}>();

const kind = ref<CalibrationMeasurement['kind']>('local');
const selectedLimb = ref<Limb>('rh');
const value = ref(700);
const low = ref(120);
const high = ref(220);
const formMessage = ref('');
const scheme = ref<'balanced' | 'minimum' | 'maximum'>('balanced');

const remaining = computed(() => Math.max(0, props.followUpLimit - props.followUpsUsed));
const quotaReached = computed(() => remaining.value === 0);
const selectedDistribution = computed(() => scheme.value === 'minimum' ? props.analysis.minimum
  : scheme.value === 'maximum' ? props.analysis.maximum : props.analysis.balanced);

const wallStates = computed<Record<string, string>>(() => {
  const states: Record<string, string> = {};
  limbs.forEach(limb => { states[props.contacts[limb]] = 'occupied'; });
  if (kind.value === 'local') states[props.contacts[selectedLimb.value]] = 'target';
  return states;
});

const overlayLoads = computed(() => {
  const distribution = selectedDistribution.value;
  if (!distribution) return [];
  return props.analysis.ranges.map(range => ({
    limb: range.limb,
    holdId: range.holdId,
    min: range.min,
    max: range.max,
    selected: distribution.vectors[range.limb].pressure,
    fx: distribution.vectors[range.limb].fx,
    fy: distribution.vectors[range.limb].fy,
  }));
});
const rangeScale = computed(() => Math.max(420, ...props.analysis.ranges.map(range => range.max)));
function rangePercent(value: number) {
  return Math.min(100, Math.max(0, value / rangeScale.value * 100));
}
function rangeWidthPercent(range: { min: number; max: number; width: number }) {
  return Math.max(2, Math.min(100 - rangePercent(range.min), range.width / rangeScale.value * 100));
}

function describeMeasurement(measurement: CalibrationMeasurement) {
  if (measurement.kind === 'total') {
    return `总压力 ${measurement.value} ± ${measurement.error ?? 0} N`;
  }
  if (measurement.kind === 'difference') {
    const v = Number(measurement.value ?? 0);
    return `左右差值 ${v >= 0 ? '+' : ''}${v} ± ${measurement.error ?? 0} N`;
  }
  const limb = measurement.limb ?? 'rh';
  return `${limbNames[limb]} · ${props.contacts[limb]} 号点局部区间 ${measurement.low}–${measurement.high} N`;
}

const conflictLabels = computed(() => {
  const ids = new Set(props.analysis.conflict?.measurementIds ?? []);
  return props.measurements.filter(item => ids.has(item.id)).map(describeMeasurement);
});

function choosePosition(limb: Limb) {
  selectedLimb.value = limb;
  kind.value = 'local';
  formMessage.value = '';
}

function chooseKind(next: CalibrationMeasurement['kind']) {
  kind.value = next;
  formMessage.value = '';
  if (next === 'difference' && Math.abs(value.value) > 200) value.value = 0;
  if (next === 'total' && value.value <= 0) value.value = 700;
}

function submit() {
  formMessage.value = '';
  if (quotaReached.value) {
    formMessage.value = `补测次数已用完（上限 ${props.followUpLimit} 次）`;
    return;
  }
  if (kind.value === 'local') {
    if (!Number.isFinite(low.value) || !Number.isFinite(high.value) || low.value > high.value || low.value < 0) {
      formMessage.value = '请输入有效的非负区间，且下限不大于上限';
      return;
    }
    emit('add', { kind: 'local', limb: selectedLimb.value, low: low.value, high: high.value });
  } else {
    if (!Number.isFinite(value.value) || (kind.value === 'total' && value.value < 0)) {
      formMessage.value = '请输入有效读数';
      return;
    }
    emit('add', { kind: kind.value, value: value.value });
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="calibration-backdrop" @click.self="emit('close')">
      <section class="calibration-dialog" role="dialog" aria-modal="true" aria-label="压力标定台">
        <header class="calibration-head">
          <div>
            <span class="calibration-kicker">PRESSURE BALANCE LAB</span>
            <h2>压力标定台 · 四点共同承重</h2>
            <p>按当前攀爬姿态选择测量位置，录入模拟鞋垫/手套读数；所有分担均通过接触方向、力平衡与力矩平衡校验。</p>
          </div>
          <button class="icon-button" aria-label="关闭压力标定台" @click="emit('close')"><X :size="19" /></button>
        </header>

        <div class="calibration-grid">
          <div class="calibration-wall-wrap">
            <WallBoard
              :route="route"
              :states="wallStates"
              :locked="true"
              caption="箭头为所选可行分担；颜色越红表示该点越难判断"
              @reset="emit('reset')"
            >
              <template #climber>
                <ClimberPose :route="route" :contacts="contacts" :selected="analysis.hardest ?? selectedLimb" />
                <LoadOverlay :route="route" :loads="overlayLoads" :hardest="analysis.hardest" />
              </template>
            </WallBoard>

            <div class="scheme-row" role="group" aria-label="选择可行分担方案">
              <button :class="{ active: scheme === 'balanced' }" :disabled="!analysis.feasible" @click="scheme = 'balanced'">均衡方案</button>
              <button :class="{ active: scheme === 'minimum' }" :disabled="!analysis.feasible" @click="scheme = 'minimum'">最难点下限</button>
              <button :class="{ active: scheme === 'maximum' }" :disabled="!analysis.feasible" @click="scheme = 'maximum'">最难点上限</button>
            </div>
            <p class="scheme-hint">下限与上限是两种仍能解释同一组读数的分担；所有点的可行范围均保留在右侧。</p>
          </div>

          <aside class="calibration-side">
            <div class="quota-line" data-testid="calibration-quota">
              <span>补测额度</span>
              <b :class="{ exhausted: quotaReached }">{{ followUpsUsed }} / {{ followUpLimit }} 次</b>
            </div>

            <section class="calib-block">
              <h3>1. 选择测量位置</h3>
              <div class="position-grid">
                <button
                  v-for="limb in limbs" :key="limb"
                  :class="{ active: selectedLimb === limb && kind === 'local' }"
                  :aria-pressed="selectedLimb === limb && kind === 'local'"
                  @click="choosePosition(limb)"
                >
                  <small>{{ limbTags[limb] }} · {{ limb.endsWith('f') ? '鞋垫' : '手套' }}</small>
                  <b>{{ limbNames[limb] }}</b>
                  <span>{{ contacts[limb] }} 点</span>
                </button>
              </div>

              <div class="type-tabs" role="group" aria-label="读数类型">
                <button :class="{ active: kind === 'local' }" @click="chooseKind('local')">局部区间</button>
                <button :class="{ active: kind === 'total' }" @click="chooseKind('total')">总压力</button>
                <button :class="{ active: kind === 'difference' }" @click="chooseKind('difference')">左右差值</button>
              </div>

              <div v-if="kind === 'local'" class="range-inputs">
                <label>局部传感器下限 N
                  <input v-model.number="low" type="number" min="0" step="1" :disabled="quotaReached" />
                </label>
                <label>局部传感器上限 N
                  <input v-model.number="high" type="number" min="0" step="1" :disabled="quotaReached" />
                </label>
              </div>
              <label v-else class="single-input">
                {{ kind === 'total' ? '总压力读数（N）' : '左右差值（左减右，N）' }}
                <input v-model.number="value" type="number" step="1" :min="kind === 'total' ? 0 : undefined" :disabled="quotaReached" />
              </label>

              <label class="error-input">补测仪表误差 ±{{ sensorError }} N
                <input
                  :value="sensorError"
                  type="range" min="2" max="60" step="1"
                  @input="emit('update:sensorError', Number(($event.target as HTMLInputElement).value))"
                />
              </label>

              <p v-if="formMessage" class="form-error" role="alert">{{ formMessage }}</p>
              <button class="add-reading" :disabled="quotaReached" @click="submit">
                <Plus :size="16" /> 录入并消耗一次补测
              </button>
            </section>

            <section class="calib-block readings-block">
              <div class="block-title"><h3>2. 测量依据</h3><button class="text-button" @click="emit('reset')"><RotateCcw :size="13" /> 重新采集</button></div>
              <ul class="reading-list">
                <li v-for="item in measurements" :key="item.id" :class="{ conflict: analysis.conflict?.measurementIds.includes(item.id) }">
                  <span>{{ describeMeasurement(item) }}</span>
                  <button :aria-label="'移除读数 ' + describeMeasurement(item)" @click="emit('remove', item.id)"><X :size="13" /></button>
                </li>
              </ul>
            </section>

            <section v-if="!analysis.feasible" class="conflict-box" data-testid="calibration-conflict" role="alert">
              <div class="conflict-title"><AlertTriangle :size="18" /><b>整个姿态无解</b></div>
              <template v-if="analysis.conflict && analysis.conflict.baseFeasible">
                <p v-if="analysis.conflict.measurementIds.length === 1">
                  下面这项测量与当前姿态的接触方向、力平衡或力矩平衡不相容：
                </p>
                <p v-else>
                  以下{{ conflictLabels.length || analysis.conflict.measurementIds.length }}项测量互相冲突，无法与接触方向、力和力矩平衡同时成立：
                </p>
                <ul>
                  <li v-for="label in conflictLabels" :key="label">{{ label }}</li>
                </ul>
                <p class="hint">可移除其中一项后重新求解；已用补测次数不会退还。</p>
              </template>
              <p v-else>当前姿态的接触方向、力或力矩平衡本身无解，请重置姿态或标定台。</p>
            </section>

            <template v-else>
              <section class="calib-block ranges-block">
                <h3>3. 各点可行范围</h3>
                <p class="balance-proof">已满足接触方向（摩擦锥/不可拉）、力平衡 ΣF=0 与力矩平衡 Στ=0。</p>
                <div v-for="range in analysis.ranges" :key="range.limb" class="range-row"
                  :class="{ hardest: analysis.hardest === range.limb }"
                  :data-limb="range.limb" data-testid="load-range">
                  <div class="range-heading">
                    <b>{{ limbNames[range.limb] }} · {{ range.holdId }}</b>
                    <span>{{ range.min }}–{{ range.max }} N <em>宽 {{ range.width }}</em></span>
                  </div>
                  <div class="range-track">
                    <i :style="{ left: rangePercent(range.min) + '%', width: rangeWidthPercent(range) + '%' }"></i>
                    <u :style="{ left: rangePercent(selectedDistribution?.vectors[range.limb].pressure ?? range.center) + '%' }"></u>
                  </div>
                </div>
              </section>

              <section v-if="analysis.recommendation && remaining > 0" class="recommend-box" data-testid="calibration-recommendation" aria-label="补测建议">
                <div class="conflict-title"><Lightbulb :size="18" /><b>下一次补测建议</b></div>
                <p>
                  最难判断的是 <strong>{{ limbNames[analysis.hardest ?? 'rh'] }} · {{ analysis.recommendation.holdId }} 号点</strong>。
                  建议测 <strong>{{ limbNames[analysis.recommendation.limb] }} · {{ analysis.recommendation.holdId }} 号点</strong>。
                </p>
                <p class="worst">考虑 ±{{ sensorError }} N 读数误差，极小极大评估的最差结果仍可把范围从 {{ analysis.recommendation.currentWidth }} N
                  缩到 <strong>≤ {{ analysis.recommendation.worstWidth }} N</strong>（保证减少 {{ analysis.recommendation.guaranteedReduction }} N）。</p>
                <p class="quota-strategy">剩余 {{ remaining }} 次补测：{{ remaining === 1 ? '这是最后一次，已按一次后的最差结果选点。' : '先按当前最差结果选点，每次真实读数后滚动重算。' }}</p>
                <div class="candidate-list">
                  <span v-for="candidate in analysis.recommendation.candidates" :key="candidate.limb"
                    :class="{ best: candidate.limb === analysis.recommendation?.limb }">
                    {{ limbTags[candidate.limb] }} 最差 {{ candidate.worstWidth }}N
                  </span>
                </div>
                <button class="simulate-button" @click="emit('simulate', false)"><Sparkles :size="15" /> 模拟该点补测</button>
                <button class="worst-button" @click="emit('simulate', true)">直接填入最差误差情形</button>
              </section>
              <section v-else-if="quotaReached" class="recommend-box muted">
                <div class="conflict-title"><CheckCircle2 :size="17" /><b>补测次数已用完</b></div>
                <p>请基于当前保留的可行范围选择最终标定。</p>
              </section>
              <section v-else class="recommend-box muted">
                <div class="conflict-title"><CheckCircle2 :size="17" /><b>范围已到误差下限</b></div>
                <p>最难判断岩点的区间宽度已不超过两次误差，继续补测的保证收益很小。</p>
              </section>

              <button class="apply-button" data-testid="apply-calibration"
                :disabled="!analysis.feasible || actionLocked"
                @click="emit('apply', scheme)">
                <CheckCircle2 :size="17" />
                {{ actionLocked ? '挑战已结束，请重开路线后使用标定' : '选定此标定并用于下一次动作' }}
              </button>
            </template>
          </aside>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.calibration-backdrop {
  position: fixed; inset: 0; z-index: 80; padding: 24px;
  background: rgba(7, 17, 15, .76); backdrop-filter: blur(5px);
  display: grid; place-items: center; overflow: auto;
}
.calibration-dialog {
  width: min(1240px, 100%); max-height: min(94vh, 1000px); overflow: auto;
  background: #172a25; border: 1px solid #526b5d; border-radius: 12px;
  box-shadow: 0 28px 90px #0009;
}
.calibration-head { display: flex; justify-content: space-between; gap: 18px; padding: 20px 22px 16px; border-bottom: 1px solid var(--line); }
.calibration-kicker { color: #8faf98; font: 700 12px/1 'Barlow Condensed', sans-serif; letter-spacing: .16em; }
.calibration-head h2 { margin: 5px 0 6px; font-size: 24px; }
.calibration-head p { color: var(--muted); font-size: 13px; }
.calibration-grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(360px, .85fr); gap: 0; }
.calibration-wall-wrap { padding: 16px; border-right: 1px solid var(--line); min-width: 0; }
.scheme-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 12px; }
.scheme-row button, .type-tabs button, .position-grid button {
  border: 1px solid #4c6053; background: #253a31; border-radius: 6px; padding: 9px 8px; font-size: 13px;
}
.scheme-row button.active, .type-tabs button.active, .position-grid button.active { border-color: var(--yellow); color: var(--yellow); background: #3d4630; }
.scheme-row button:disabled { opacity: .45; }
.scheme-hint { margin-top: 8px; color: var(--muted); font-size: 12px; line-height: 1.5; }
.calibration-side { padding: 16px 18px 20px; min-width: 0; }
.quota-line { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; background: #10221c; border: 1px solid var(--line); border-radius: 7px; font-size: 13px; color: var(--muted); }
.quota-line b { color: #cde5b4; font: 700 18px/1 'Barlow Condensed', sans-serif; }
.quota-line b.exhausted { color: #ffab99; }
.calib-block { padding: 15px 0; border-bottom: 1px solid var(--line); }
.calib-block h3 { font-size: 14px; margin-bottom: 10px; }
.position-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; }
.position-grid button { display: grid; grid-template-columns: auto 1fr; gap: 2px 6px; text-align: left; min-width: 0; }
.position-grid small { color: #91a99a; font: 700 13px/1 'Barlow Condensed', sans-serif; }
.position-grid b { font-size: 12px; }
.position-grid span { grid-column: 1 / -1; color: var(--muted); font-size: 11px; }
.type-tabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 12px 0 10px; }
.type-tabs button { padding: 8px 4px; font-size: 12px; }
.range-inputs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.calibration-side label { display: grid; gap: 5px; color: var(--muted); font-size: 12px; }
.calibration-side input[type='number'] {
  width: 100%; min-height: 38px; border: 1px solid #52685b; border-radius: 5px; background: #0f211b;
  color: #eff5e6; padding: 0 9px; font-size: 14px; font-weight: 700;
}
.single-input { margin-top: 2px; }
.error-input { margin-top: 10px; }
.error-input input { accent-color: var(--yellow); width: 100%; }
.form-error { color: #ffb6a6; font-size: 12px; margin: 8px 0 0; }
.add-reading, .apply-button, .simulate-button {
  display: flex; align-items: center; justify-content: center; gap: 7px; width: 100%; min-height: 41px;
  margin-top: 11px; border: 0; border-radius: 6px; background: var(--yellow); color: #263025; font-weight: 800;
}
.add-reading:disabled, .apply-button:disabled { background: #364d40; color: #aebfaf; cursor: not-allowed; }
.block-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.text-button { display: inline-flex; align-items: center; gap: 4px; border: 0; background: none; color: #b9d2a7; font-size: 12px; padding: 2px; }
.reading-list { list-style: none; margin: 9px 0 0; padding: 0; display: grid; gap: 6px; max-height: 150px; overflow: auto; }
.reading-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 9px; border: 1px solid #3c5148; border-radius: 5px; background: #21362e; font-size: 12px; }
.reading-list li.conflict { border-color: #d97866; background: #4a2c27; color: #ffd4ca; }
.reading-list button { flex: 0 0 auto; display: grid; place-items: center; width: 22px; height: 22px; border: 0; border-radius: 4px; background: #385145; }
.conflict-box, .recommend-box { margin-top: 14px; padding: 13px; border: 1px solid #8a5146; border-radius: 8px; background: #3d2925; }
.conflict-title { display: flex; align-items: center; gap: 8px; color: #ffb4a4; }
.conflict-box p, .recommend-box p { margin: 9px 0 0; color: #e4d7cf; font-size: 13px; line-height: 1.55; }
.conflict-box ul { margin: 8px 0 0; padding-left: 18px; display: grid; gap: 4px; font-size: 12px; }
.conflict-box .hint { color: #d6b8ad; font-size: 12px; }
.ranges-block { border-bottom: 0; }
.balance-proof { margin: -2px 0 8px; color: #a9cba0; font-size: 11px; line-height: 1.45; }
.range-row { padding: 8px 0; }
.range-heading { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; margin-bottom: 6px; }
.range-heading b { font-size: 12px; }
.range-heading span { color: #d5e1d1; white-space: nowrap; }
.range-heading em { color: #9fb4a4; font-style: normal; margin-left: 5px; }
.range-row.hardest .range-heading b { color: #ffb09e; }
.range-track { position: relative; height: 7px; border-radius: 4px; background: #0e211b; overflow: visible; }
.range-track i { position: absolute; top: 0; height: 100%; min-width: 3px; border-radius: 4px; background: #8fca83; opacity: .72; }
.hardest .range-track i { background: #ff9d8a; }
.range-track u { position: absolute; top: -3px; width: 3px; height: 13px; background: #fff4c8; border-radius: 2px; }
.recommend-box { border-color: #7b7440; background: #383821; }
.recommend-box .conflict-title { color: #ffe08a; }
.recommend-box .worst { color: #f1e5bd; }
.quota-strategy { color: #d8c98f !important; font-size: 12px !important; }
.candidate-list { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 9px; }
.candidate-list span { padding: 3px 7px; border-radius: 999px; background: #263a2f; border: 1px solid #4c6053; color: #c9d8c6; font-size: 11px; }
.candidate-list span.best { border-color: var(--yellow); color: var(--yellow); }
.simulate-button { background: #9ed18c; color: #1d3024; }
.worst-button { width: 100%; margin-top: 7px; border: 1px solid #b9915d; border-radius: 6px; background: transparent; color: #ffd39b; min-height: 34px; font-size: 12px; }
.recommend-box.muted { border-color: var(--line); background: #21362e; }
.recommend-box.muted .conflict-title { color: #cde5b4; }
.apply-button { margin-top: 14px; background: #bfe0a6; }
.apply-button:hover { background: #d4f0bd; }
@media (max-width: 980px) {
  .calibration-grid { grid-template-columns: 1fr; }
  .calibration-wall-wrap { border-right: 0; border-bottom: 1px solid var(--line); }
}
@media (max-width: 620px) {
  .calibration-backdrop { padding: 0; }
  .calibration-dialog { border-radius: 0; max-height: 100vh; min-height: 100vh; }
  .calibration-head { padding: 15px; }
  .calibration-grid { }
  .calibration-wall-wrap, .calibration-side { padding: 12px; }
  .position-grid { grid-template-columns: 1fr 1fr; }
}
</style>
