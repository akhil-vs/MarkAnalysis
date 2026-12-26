import React from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { AuthProvider } from "./auth.jsx";
import { ConfirmProvider } from "./components/ConfirmDialog.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import { ToastProvider } from "./components/Toast.jsx";
import { WorkspaceProvider } from "./workspace.jsx";
import App from "./App.jsx";
import { installBrowserErrorReporting } from "./lib/reportBrowserError.js";
import "./index.css";

installBrowserErrorReporting();

// Pages can only hold back navigation (unsaved marks) under a data router.
const router = createBrowserRouter([
  {
    path: "*",
    element: (
      <ErrorBoundary>
        <AuthProvider>
          <WorkspaceProvider>
            <ToastProvider>
              <ConfirmProvider>
                <App />
              </ConfirmProvider>
            </ToastProvider>
          </WorkspaceProvider>
        </AuthProvider>
      </ErrorBoundary>
    ),
  },
]);

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <RouterProvider router={router} />
    </ErrorBoundary>
  </React.StrictMode>
);
