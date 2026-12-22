<script setup lang="ts">
import { computed, ref } from "vue";
import { data } from "./retry.data";

// Group the demo's events by virtual instant. The labels tell the story
// while the times and endpoints come from the replay-tested recording.
const times = [...new Set(data.trace.events.map((event) => event.t))];
const steps = [
  "The client submits order-7.",
  "The store accepts it and sends a receipt.",
  "No receipt yet. The client tries again.",
  "The receipt arrives after the retry.",
  "The store accepts the same order twice.",
];
const current = ref(times.length - 1);
const complete = computed(() => current.value === times.length - 1);
const x = (node?: string) => (node === "client" ? 104 : 362);
const y = (step: number) => 46 + step * 44;
const routes = [
  { send: 0, delivery: 1, label: "order-7", offset: -14 },
  { send: 2, delivery: 4, label: "receipt", offset: -16 },
  { send: 3, delivery: 5, label: "retry", offset: 25 },
].map(({ send, delivery, label, offset }) => {
  const start = data.trace.events[send]!;
  const end = data.trace.events[delivery]!;
  const from = times.indexOf(start.t);
  const to = times.indexOf(end.t);
  return { from, to, x1: x(start.from), x2: x(end.to), label, offset };
});
</script>

<template>
  <figure
    class="recording"
    aria-label="Recorded simulation of a duplicate order"
  >
    <figcaption>
      <strong>Duplicate order</strong>
      <span>Seed {{ data.seed }}</span>
    </figcaption>
    <svg
      viewBox="0 0 414 247"
      role="img"
      aria-label="A retry at 15 milliseconds crosses the receipt arriving at 17 milliseconds. The store receives the duplicate at 26 milliseconds."
    >
      <defs>
        <marker
          id="tip"
          markerWidth="7"
          markerHeight="7"
          refX="6"
          refY="3.5"
          orient="auto"
        >
          <path d="M0,0 L7,3.5 L0,7 Z" fill="var(--vp-c-brand-1)" />
        </marker>
      </defs>
      <g
        v-for="(time, i) in times"
        :key="time"
        :class="{ future: i > current }"
      >
        <text x="53" :y="y(i) + 4" text-anchor="end" class="time">
          {{ time }} ms
        </text>
        <line x1="67" x2="393" :y1="y(i)" :y2="y(i)" class="guide" />
      </g>
      <g v-for="node in ['client', 'store']" :key="node">
        <text :x="x(node)" y="18" text-anchor="middle" class="actor">
          {{ node }}
        </text>
        <line :x1="x(node)" :x2="x(node)" y1="28" y2="239" class="lifeline" />
      </g>
      <g
        v-for="route in routes"
        :key="route.label"
        :class="{ future: route.from > current }"
      >
        <line
          :x1="route.x1"
          :y1="y(route.from)"
          :x2="route.x2"
          :y2="y(route.to)"
          class="route"
          :stroke-dasharray="route.to > current ? '5 5' : undefined"
          marker-end="url(#tip)"
        />
        <circle :cx="route.x1" :cy="y(route.from)" r="4" />
        <text
          x="233"
          :y="(y(route.from) + y(route.to)) / 2 + route.offset"
          text-anchor="middle"
          class="label"
        >
          {{ route.label }}
        </text>
      </g>
      <circle
        v-if="complete"
        :cx="x('store')"
        :cy="y(current)"
        r="6"
        class="failure"
      />
    </svg>
    <div class="steps">
      <p role="status" :class="{ failed: complete }">{{ steps[current] }}</p>
      <div class="controls">
        <button
          type="button"
          aria-label="Previous instant"
          :disabled="current === 0"
          @click="current--"
        >
          <span class="vpi-chevron-left" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="advance"
          @click="current = complete ? 0 : current + 1"
        >
          {{ complete ? "Replay" : "Next" }}
          <span v-if="!complete" class="vpi-chevron-right" aria-hidden="true" />
        </button>
      </div>
    </div>
  </figure>
</template>

<style scoped>
.recording {
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-elv);
  border-radius: 10px;
  overflow: hidden;
  font-size: 14px;
}
figcaption,
.steps,
.controls,
button {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
figcaption {
  padding: 14px 20px;
  border-bottom: 1px solid var(--vp-c-divider);
}
figcaption span,
.time,
.label {
  color: var(--vp-c-text-2);
  font: 13px/1.5 var(--vp-font-family-mono);
  font-variant-numeric: tabular-nums;
}
svg {
  display: block;
  width: 100%;
  max-height: 310px;
  padding: 16px;
  fill: var(--vp-c-text-1);
}
.actor {
  font: 550 15px var(--vp-font-family-base);
}
.time {
  fill: var(--vp-c-text-2);
}
.guide {
  stroke: var(--vp-c-divider);
  stroke-dasharray: 2 5;
}
.lifeline {
  stroke: var(--vp-c-border);
  stroke-width: 1.5;
}
.route {
  stroke: var(--vp-c-brand-1);
  stroke-width: 1.8;
}
circle,
.label {
  fill: var(--vp-c-brand-1);
}
.label {
  font-size: 14px;
  stroke: var(--vp-c-bg-elv);
  stroke-width: 5px;
  paint-order: stroke;
}
.failure {
  fill: var(--alert);
}
.future {
  opacity: 0.18;
}
.steps {
  min-height: 72px;
  gap: 14px;
  padding: 12px 16px 12px 20px;
  border-top: 1px solid var(--vp-c-divider);
}
p {
  line-height: 1.45;
  text-wrap: pretty;
}
.failed {
  color: var(--alert);
}
.controls {
  gap: 6px;
}
button {
  justify-content: center;
  gap: 3px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  width: 38px;
  height: 38px;
  font-size: 13px;
  font-weight: 550;
}
button:disabled {
  color: var(--vp-c-text-3);
  opacity: 0.55;
}
.advance {
  width: 72px;
}
@media (hover: hover) and (pointer: fine) {
  button:enabled:hover {
    border-color: var(--vp-c-border);
    background: var(--vp-c-bg-soft);
  }
}
@media (pointer: coarse) {
  button {
    min-width: 44px;
    height: 44px;
  }
}
@media (max-width: 520px) {
  figcaption {
    padding: 12px 14px;
  }
  svg {
    padding: 12px 6px;
  }
  .time,
  .label {
    font-size: 16px;
  }
  .actor {
    font-size: 17px;
  }
  .steps {
    padding: 12px 14px;
    font-size: 13px;
  }
}
@media (max-width: 380px) {
  .steps {
    flex-wrap: wrap;
    gap: 8px;
  }
  p {
    width: 100%;
    min-height: 38px;
  }
  .controls {
    margin-left: auto;
  }
}
</style>
