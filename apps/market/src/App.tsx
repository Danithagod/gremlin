import * as React from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { SiteHeader, Logo } from "@/components/SiteHeader";
import { api } from "@/lib/api";
import { StoreProvider } from "@/lib/store";
import type { Config } from "@/lib/types";
import { AccountPage } from "@/screens/AccountPage";
import { CartPage } from "@/screens/CartPage";
import { CatalogPage } from "@/screens/CatalogPage";
import { CheckoutPage } from "@/screens/CheckoutPage";
import { NotFoundPage } from "@/screens/NotFoundPage";
import { OrderPage } from "@/screens/OrderPage";
import { ProductPage } from "@/screens/ProductPage";
import { SavedPage } from "@/screens/SavedPage";

function ScrollToTop() {
  const { pathname } = useLocation();
  React.useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

const TITLES: [RegExp, string][] = [
  [/^\/$/, "Shop"],
  [/^\/product\//, "Product"],
  [/^\/cart$/, "Cart"],
  [/^\/checkout$/, "Checkout"],
  [/^\/order\//, "Order confirmation"],
  [/^\/account$/, "Your account"],
  [/^\/saved$/, "Saved items"],
];

function DocumentTitle() {
  const { pathname } = useLocation();
  React.useEffect(() => {
    const t = TITLES.find(([re]) => re.test(pathname))?.[1] ?? "Not found";
    document.title = `${t} · Thimbleoak`;
  }, [pathname]);
  return null;
}

function Shell() {
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-card focus:px-3 focus:py-2">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Routes>
          <Route path="/" element={<CatalogPage />} />
          <Route path="/product/:slug" element={<ProductPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/order/:id" element={<OrderPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/saved" element={<SavedPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      <footer className="border-t bg-card">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:justify-between">
          <span>© Thimbleoak Goods Co. — kitchen & home, made to be used.</span>
          <span>Prices in USD · Sales tax 8.25% · Codes: WELCOME10, TAKE15 ($15 off $100+)</span>
        </div>
      </footer>
    </div>
  );
}

export function App() {
  const [config, setConfig] = React.useState<Config | null>(null);
  const [failed, setFailed] = React.useState(false);

  const load = React.useCallback(() => {
    setFailed(false);
    api.config().then(setConfig).catch(() => setFailed(true));
  }, []);
  React.useEffect(load, [load]);

  if (!config) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6">
        <div className="flex items-center justify-between">
          <BrowserRouter>
            <Logo />
          </BrowserRouter>
          <Skeleton className="h-9 w-24" />
        </div>
        {failed ? (
          <div className="flex flex-col items-start gap-3">
            <p>We couldn't load the store.</p>
            <Button onClick={load}>Try again</Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3" aria-label="Loading store">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="aspect-square w-full" />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <BrowserRouter>
      <StoreProvider config={config}>
        <TooltipProvider delayDuration={300}>
          <ScrollToTop />
          <DocumentTitle />
          <Shell />
          <Toaster position="bottom-right" duration={4000} closeButton />
        </TooltipProvider>
      </StoreProvider>
    </BrowserRouter>
  );
}
