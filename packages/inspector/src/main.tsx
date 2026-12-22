import { mountInspector } from "./mount.js";
import { StandaloneNav } from "./StandaloneNav.js";
import "./styles.css";

const el = document.getElementById("root");
if (!el) throw new Error("#root element not found in index.html");

mountInspector(el, <StandaloneNav />);
