// The same recorded counter failure used by the Vitest replay tests.
// Import data only. Core and the Vitest engine never run in the browser.
import recording from "../../vitest/test/fixtures/capsules/counter-0.json";
import { parseCapsule } from "./capsule.js";

export const DEMO_CAPSULE = parseCapsule(JSON.stringify(recording));
