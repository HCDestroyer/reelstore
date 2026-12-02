import "./core/polyfills-install";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { setupNative } from "./core/native";
import { startThemeSync } from "./store/settings";
import "./styles/index.css";

setupNative();
startThemeSync();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
