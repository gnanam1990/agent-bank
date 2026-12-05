import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { StatusProvider } from "./components/StatusRegion";
import "./styles.css";

const container = document.getElementById("root");
if (!container) throw new Error("index.html is missing the #root element.");

createRoot(container).render(
  <StrictMode>
    <StatusProvider>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <App pathname={window.location.pathname} />
    </StatusProvider>
  </StrictMode>,
);
