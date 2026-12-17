import { QueryClient } from "@tanstack/react-query";

// Lookups (run list, summaries, findings, ledger) are cached across screens: going back to
// a screen shows what was loaded before at once and refreshes it quietly.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, gcTime: 10 * 60_000, refetchOnWindowFocus: false, retry: 1 },
  },
});
