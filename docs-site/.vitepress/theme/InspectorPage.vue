<script setup lang="ts">
import { useData } from "vitepress";
import { onBeforeUnmount, onMounted, ref } from "vue";
import styles from "./inspector.css?inline";

const { isDark } = useData();
const host = ref<HTMLElement>();
let unmount: (() => void) | undefined;

onMounted(async () => {
  // Local search renders detached pages to extract their text.
  if (!host.value?.isConnected) return;
  const { mountInspector } = await import(
    "../../../packages/inspector/src/mount.js"
  );
  if (!host.value) return;

  // Isolate the viewer's button, input and chart styles from the docs navigation.
  const shadow = host.value.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = styles;
  const container = document.createElement("div");
  shadow.append(style, container);
  unmount = mountInspector(container);
});

onBeforeUnmount(() => unmount?.());

// VitePress sees the shadow host as the target of its "/" search shortcut.
function keepFilterInput(event: KeyboardEvent) {
  const target = event.composedPath()[0];
  if (
    event.key === "/" &&
    target instanceof HTMLElement &&
    target.matches("input, textarea")
  ) {
    event.stopPropagation();
  }
}
</script>

<template>
  <div
    ref="host"
    class="viewer"
    :data-theme="isDark ? 'dark' : 'light'"
    @keydown="keepFilterInput"
  >
    <slot />
  </div>
</template>

<style scoped>
.viewer {
  --page: var(--vp-c-bg);
  --line: var(--vp-c-divider);
  --text: var(--vp-c-text-1);
  --muted: var(--vp-c-text-2);
  --blue: var(--vp-c-brand-1);
  --mono: var(--vp-font-family-mono);
  --inspector-title: 500 clamp(2.2rem, 4.2vw, 3rem)/1.08 var(--display);
  width: min(1100px, 100% - 64px);
  margin: 0 auto;
  font-family: var(--vp-font-family-base);
}
.viewer :deep(h1) {
  padding-block: 28px 6px;
  font: var(--inspector-title);
  letter-spacing: -0.04em;
}
@media (max-width: 767px) {
  .viewer {
    width: calc(100% - 40px);
  }
}
</style>
