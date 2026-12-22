---
layout: page
sidebar: false
aside: false
pageClass: inspector-page
title: Trace inspector for Node.js simulations
description: Step through a recorded Node.js simulation or open a Chronos failure capsule. Follow messages, inspect dropped deliveries and jump to the failed invariant.
---

<script setup>
import { inject } from "vue"
import InspectorPage from "../.vitepress/theme/InspectorPage.vue"
const capsule = inject("inspectorCapsule", null)
</script>

<InspectorPage :key="capsule">

# Trace inspector

Open a Chronos failure capsule or explore the recorded demo. The interactive viewer requires JavaScript.

</InspectorPage>
