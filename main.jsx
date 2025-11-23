// main.jsx

import React from "react";
import { createRoot } from "react-dom/client";
import App from "./Zaiq_e_Punjab_App.jsx";

// Import the CSS file to ensure Parcel compiles and includes Tailwind styling
import "./style.css";

const container = document.getElementById("root");

if (container) {
  const root = createRoot(container);

  // This tells React to render your App component inside the 'root' div
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
} else {
  console.error("Failed to find the root element with ID 'root'.");
}
