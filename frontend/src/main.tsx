import React from "react";
import ReactDOM from "react-dom/client";

import App from "./App";
// The ported viewer brings its own theme and print styles; ours layer on top.
import "./viewer.css";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
