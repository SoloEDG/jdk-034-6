<script setup lang="ts">
import type { CalibrationLoad, Limb, Route } from '../../../shared/types';
import { holdAt } from '../../wall/lib/holds';
import { limbTags } from '../../limbs/lib/support';

const props = defineProps<{
  route: Route;
  loads: CalibrationLoad[];
  hardest?: Limb | null;
  scale?: number;
}>();

function end(load: CalibrationLoad) {
  const hold = holdAt(props.route, load.holdId);
  const scale = props.scale ?? 0.17;
  return {
    x1: hold.x,
    y1: hold.y,
    x2: hold.x + load.fx * scale,
    y2: hold.y + load.fy * scale,
    tx: hold.x + load.fx * scale + (load.fx >= 0 ? 8 : -8),
    ty: hold.y + load.fy * scale + 4,
  };
}

function strokeWidth(load: CalibrationLoad) {
  return Math.max(3.5, Math.min(9, 2.5 + load.selected / 85));
}
</script>

<template>
  <g class="load-overlay" pointer-events="none">
    <defs>
      <marker id="calibration-arrow" markerWidth="9" markerHeight="9" refX="7.5" refY="4.5" orient="auto" markerUnits="strokeWidth">
        <path d="M0,0 L9,4.5 L0,9 Z" fill="#ffd66b" />
      </marker>
      <marker id="calibration-arrow-hard" markerWidth="9" markerHeight="9" refX="7.5" refY="4.5" orient="auto" markerUnits="strokeWidth">
        <path d="M0,0 L9,4.5 L0,9 Z" fill="#ff9d8a" />
      </marker>
    </defs>
    <g v-for="load in loads" :key="load.limb" :class="{ hard: hardest === load.limb }">
      <line
        :x1="end(load).x1" :y1="end(load).y1" :x2="end(load).x2" :y2="end(load).y2"
        class="load-arrow"
        :stroke-width="strokeWidth(load)"
        :marker-end="`url(#${hardest === load.limb ? 'calibration-arrow-hard' : 'calibration-arrow'})`"
      />
      <text
        :x="end(load).tx" :y="end(load).ty"
        class="load-value"
        :text-anchor="load.fx >= 0 ? 'start' : 'end'"
      >{{ limbTags[load.limb] }} {{ Math.round(load.selected) }}N</text>
    </g>
  </g>
</template>

<style scoped>
.load-arrow {
  stroke: #ffd66b;
  stroke-linecap: round;
  opacity: .94;
  filter: drop-shadow(0 2px 2px #10241ee6);
}
.hard .load-arrow { stroke: #ff9d8a; }
.load-value {
  fill: #fff8df;
  stroke: #173028;
  stroke-width: 4px;
  paint-order: stroke;
  font-size: 13px;
  font-weight: 800;
  font-family: 'Barlow Condensed', 'PingFang SC', sans-serif;
}
</style>
