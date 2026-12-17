import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/query";
import { TooltipProvider } from "@/components/ui/tooltip";
import App from "./App";
import "./index.css";

// The entrance cascade plays once, on first load. After that, moving between screens is
// instant: no fade from blank.
setTimeout(() => document.documentElement.setAttribute("data-settled", ""), 1400);

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={200}>
        <App />
      </TooltipProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
