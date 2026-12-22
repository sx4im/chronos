// The failing scenario from "chronos demo". Run with "chronos sweep retry.mjs 50".
export const nodes = ["client", "store"];
export const network = { minLatency: 8, maxLatency: 12 };

export function body(sim) {
  const client = sim.nodes[0].env;
  const store = sim.nodes[1].env;
  let received = false;
  let orders = 0;

  client.net.onReceive(() => { received = true; });
  store.net.onReceive((from) => {
    orders++;
    store.net.send(from, "ack");
  });

  const submit = () => client.net.send("store", "order-7");
  submit();
  client.setTimeout(() => {
    if (!received) submit();
  }, 15);
  sim.addInvariant({
    name: "one order per request",
    kind: "safety",
    check: () => orders <= 1,
  });
}
