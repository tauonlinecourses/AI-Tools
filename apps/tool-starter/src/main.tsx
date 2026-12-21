import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "@workspace/ui/styles";
import { ToolAuthGate } from "@workspace/auth/ToolAuthGate";
import { ErrorBoundary } from "@workspace/ui";
import App from "./App";
import { STARTER_BASE, STARTER_TOOL_ID, starterHomePath } from "./paths";

// Standalone dev entry only. In production the hub renders <App /> through its
// own host component (apps/hub/src/components/<Name>Host.tsx) and never loads this file.
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <ToolAuthGate toolId={STARTER_TOOL_ID}>
        <BrowserRouter>
          <Routes>
            <Route path={`${STARTER_BASE}/*`} element={<App />} />
            <Route path="*" element={<Navigate to={starterHomePath()} replace />} />
          </Routes>
        </BrowserRouter>
      </ToolAuthGate>
    </ErrorBoundary>
  </React.StrictMode>
);
