<script setup lang="ts">
import DefaultTheme from "vitepress/theme-without-fonts";
import { onMounted } from "vue";
import AsciiLogo from "./AsciiLogo.vue";

onMounted(() => {
  // Name the control from its own label and expose the shortcut separately.
  const search = document.querySelector(".DocSearch-Button");
  search?.removeAttribute("aria-label");
  search
    ?.querySelector(".DocSearch-Button-Keys")
    ?.setAttribute("aria-hidden", "true");
  search?.setAttribute("aria-keyshortcuts", "Control+k Meta+k");
});
</script>

<template>
  <DefaultTheme.Layout>
    <template #not-found>
      <main class="missing">
        <AsciiLogo />
        <h1>Page not found</h1>
        <p>Try searching the docs or start with the quickstart.</p>
        <a href="/guide/quickstart">Go to the quickstart</a>
      </main>
    </template>
  </DefaultTheme.Layout>
</template>

<style scoped>
.missing {
  padding: 16vh 20px 64px;
  text-align: center;
}
h1 {
  margin: 28px 0 16px;
  font: 500 3rem/1.1 var(--display);
}
a {
  color: var(--vp-c-brand-1);
  display: inline-block;
  margin-top: 20px;
  text-decoration: underline;
}
</style>
