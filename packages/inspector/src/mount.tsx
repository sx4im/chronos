import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";

export function mountInspector(container: HTMLElement, header?: ReactNode): () => void {
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <App header={header} />
    </StrictMode>,
  );
  return () => root.unmount();
}
