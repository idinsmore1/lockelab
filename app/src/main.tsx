import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary, RootErrorFallback } from "./components/ErrorBoundary";
import "./index.css";
import "./prototype/shellVariants.css";
import "./prototype/trackerVariants.css";
import "./prototype/calcPokemonVariants.css";
import "./prototype/saveEditorVariants.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary name="app" fallback={(p) => <RootErrorFallback {...p} />}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
