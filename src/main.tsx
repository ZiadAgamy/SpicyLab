import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./assets/fonts.css";
import "./styles.css";

// Right-click belongs to SpicyLab: no surface should show the web view's own
// menu (Back, Reload, Stop). Inputs keep theirs so copy and paste still work.
document.addEventListener("contextmenu", (event) => {
  const target = event.target as HTMLElement | null;
  if (target && target.closest("input, textarea, [contenteditable='true']")) return;
  event.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
