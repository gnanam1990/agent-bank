import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { StatusProvider } from "./components/StatusRegion";
import "./styles.css";

const container = document.getElementById("root");
if (!container) throw new Error("index.html is missing the #root element.");

const Page = import.meta.env.MODE === "replay"
  ? (await import("./replay/Replay")).Replay
  : (await import("./App")).App;

createRoot(container).render(
  <StrictMode>
    <StatusProvider>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <Page pathname={window.location.pathname} />
    </StatusProvider>
  </StrictMode>,
);
