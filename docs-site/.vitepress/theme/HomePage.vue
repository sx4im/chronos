<script setup lang="ts">
import RetryTrace from "./RetryTrace.vue";
import "./home.css";
</script>

<template>
  <main class="chronos-home">
    <section class="introduction">
      <div class="opening">
        <h1>Replay a race<br />from one seed.</h1>
        <p>
          Chronos brings deterministic simulation testing to TypeScript and
          Node.js. Control time, message delivery and network faults in Vitest.
        </p>
        <div class="actions">
          <a class="start" href="/guide/quickstart"
            >Quickstart <span class="vpi-arrow-right" aria-hidden="true"></span
          ></a>
          <a href="/inspector/?capsule=/retry-42.json" target="_self"
            >Open Inspector</a
          >
        </div>
      </div>
      <RetryTrace />
    </section>
    <section class="try-it" id="quickstart">
      <div>
        <h2>Why did it fail?</h2>
        <p>
          The client waited 15 ms for a receipt. It arrived 2 ms late. By then a
          second request was already on its way.
        </p>
        <p>
          The fix belongs in the store. Record the request ID and ignore repeat
          submissions.
        </p>
        <a class="inline-link" href="/guide/quickstart#run-the-test"
          >Test the fix <span class="vpi-arrow-right" aria-hidden="true"></span
        ></a>
      </div>
      <div class="vp-doc commands">
        <h3>Replay it locally</h3>
        <p>
          After <a href="/guide/quickstart#install">installing the CLI</a>, run
          the same example and open its timeline.
        </p>
        <slot />
        <a href="/retry-42.json" download>Download the failure capsule</a>
      </div>
    </section>
    <section id="project-layout" class="topics">
      <h2>Write a simulation</h2>
      <nav aria-label="Learn Chronos">
        <a href="/guide/di"
          ><strong>Connect your code</strong
          ><span>Give a service a virtual clock and a seeded network.</span
          ><i class="vpi-arrow-right" aria-hidden="true"></i
        ></a>
        <a href="/concepts/network"
          ><strong>Inject failures</strong
          ><span>Drop messages, split a cluster or restart a node.</span
          ><i class="vpi-arrow-right" aria-hidden="true"></i
        ></a>
        <a href="/guide/replay"
          ><strong>Reproduce a bug</strong
          ><span>Turn a failed run into a repeatable regression test.</span
          ><i class="vpi-arrow-right" aria-hidden="true"></i
        ></a>
        <a href="/guide/agents"
          ><strong>Connect an agent</strong
          ><span>Inspect recordings with MCP or install the Chronos skill.</span
          ><i class="vpi-arrow-right" aria-hidden="true"></i
        ></a>
        <a href="/examples"
          ><strong>Explore examples</strong
          ><span>Read working tests for counters, Raft, gossip and more.</span
          ><i class="vpi-arrow-right" aria-hidden="true"></i
        ></a>
      </nav>
    </section>
  </main>
</template>
