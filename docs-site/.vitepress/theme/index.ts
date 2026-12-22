import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme-without-fonts";
import { ref } from "vue";
import Layout from "./Layout.vue";
import "./custom.css";

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app, router }) {
    if (import.meta.env.SSR) return;
    // VitePress reuses the page component when only the capsule query changes.
    const capsule = ref<string | null>(null);
    app.provide("inspectorCapsule", capsule);
    router.onAfterPageLoad = () => {
      capsule.value = new URLSearchParams(location.search).get("capsule");
    };
  },
} satisfies Theme;
