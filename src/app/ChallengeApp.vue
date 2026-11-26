<script setup lang="ts">
import { computed } from 'vue';
import { Activity, ChevronRight, Gauge, Mountain, Target, X } from 'lucide-vue-next';
import { RouteList, WallBoard } from '../features/wall';
import { ClimberPose, LimbControls, limbNames } from '../features/limbs';
import { StaminaGauge } from '../features/stamina';
import { ActionPanel } from '../features/actions';
import { AttemptList, AttemptReview } from '../features/records';
import { CalibrationStation, LoadOverlay } from '../features/calibration';
import { useChallenge } from './useChallenge';

const {
  routeId, shownRoute, shownContacts, selected, shownStates, shownBalance, targetMark, locked,
  remaining, max, preview, result, target, moves, attempts, active, frame, step, stored,
  start, chooseLimb, chooseHold, execute, open, close, jump,
  stationOpen, analysis: calibrationAnalysis, measurements: calibrationMeasurements,
  sensorError, followUpLimit, followUpsUsed, applied: calibrationApplied,
  openStation, closeStation, addDraft, simulateRecommended, removeMeasurement,
  applyCalibration, clearApplied,
} = useChallenge();
const caption = computed(() => active.value ? '历史记录 · 第 ' + (step.value + 1) + ' 步'
  : result.value === 'success' ? '完攀 · ' + moves.value.length + ' 步'
    : result.value === 'fall' ? '坠落 · 可从挑战记录回看'
      : limbNames[selected.value] + ' · ' + moves.value.length + ' 步');
const calibrationSchemeName = { balanced: '均衡方案', minimum: '下限方案', maximum: '上限方案' } as const;
</script>

<template>
  <header class="masthead">
    <div class="brand"><span class="brand-icon"><Mountain :size="24" /></span><strong>CRUX</strong><span>攀岩路线挑战</span></div>
    <div class="top-status"><i></i> {{ active ? '历史回看' : result === 'success' ? '已完攀' : result === 'fall' ? '已结束' : '抱石挑战' }}</div>
  </header>

  <main class="workspace">
    <div class="dashboard">
      <RouteList :active="routeId" :reviewing="Boolean(active)" @choose="start" />
      <WallBoard :route="shownRoute" :states="shownStates" :locked="locked" :caption="caption" @choose="chooseHold" @reset="start(routeId)">
        <template #climber>
          <ClimberPose :route="shownRoute" :contacts="shownContacts" :selected="frame?.move.limb ?? selected"
            :attempted="frame?.failure ? frame.move.target : targetMark?.id" />
          <LoadOverlay v-if="calibrationApplied && !active" :route="shownRoute" :loads="calibrationApplied.loads"
            :hardest="calibrationApplied.hardest" :scale="0.13" />
        </template>
      </WallBoard>
      <aside class="console" aria-label="攀岩控制台">
        <div class="console-head"><Target :size="18" /><b>攀岩控制台</b></div>
        <div v-if="frame && active">
          <StaminaGauge :remaining="frame.energyAfter" :max="shownRoute.energy" :pending="0" />
          <AttemptReview :attempt="active" :frame="frame" :step="step" @jump="jump" @close="close" />
        </div>
        <template v-else>
          <StaminaGauge :remaining="remaining" :max="max" :pending="preview?.cost ?? 0" />
          <div class="balance-line"><span><Activity :size="15" /> 当前支撑</span><b>{{ shownBalance.margin }} 余量</b></div>
          <button class="calibration-entry" type="button" data-testid="open-calibration" @click="openStation">
            <Gauge :size="17" />
            <span><b>压力标定台</b><small>鞋垫/手套读数 · 四点分担</small></span>
            <ChevronRight :size="16" />
          </button>
          <div v-if="calibrationApplied" class="applied-calibration" role="status">
            <span><b>已锁定{{ calibrationSchemeName[calibrationApplied.scheme] }}</b><small>将写入下一次动作记录</small></span>
            <button type="button" aria-label="取消已选标定" @click="clearApplied"><X :size="14" /></button>
          </div>
          <LimbControls :contacts="shownContacts" :selected="selected" :locked="locked" @choose="chooseLimb" />
          <ActionPanel :preview="preview" :invalid-target="Boolean(target && !preview)" :locked="locked" @execute="execute" />
          <button v-if="result" class="review-button" @click="attempts[0] && open(attempts[0])">回看本次挑战 <ChevronRight :size="16" /></button>
        </template>
      </aside>
    </div>
    <AttemptList :attempts="attempts" :stored="stored" @open="open" />

    <CalibrationStation
      :open="stationOpen"
      :route="shownRoute"
      :contacts="shownContacts"
      :analysis="calibrationAnalysis"
      :measurements="calibrationMeasurements"
      :sensor-error="sensorError"
      :follow-ups-used="followUpsUsed"
      :follow-up-limit="followUpLimit"
      :action-locked="locked"
      @close="closeStation"
      @reset="start(routeId)"
      @add="addDraft"
      @remove="removeMeasurement"
      @simulate="simulateRecommended"
      @apply="applyCalibration"
      @update:sensor-error="sensorError = $event"
    />
  </main>
</template>
