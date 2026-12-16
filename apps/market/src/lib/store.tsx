import * as React from "react";
import { toast } from "sonner";
import { api, ApiError } from "./api";
import type { Cart, CartLine, Config, ProductSummary } from "./types";

type AddInput = {
  variantId: string;
  qty: number;
  optimistic: Omit<CartLine, "id" | "qty" | "lineTotal">;
};

type Store = {
  config: Config;
  bugs: boolean;
  cart: Cart | null;
  cartPending: boolean;
  cartCount: number;
  savedIds: Set<number>;
  savedLoaded: boolean;
  refreshCart: () => Promise<Cart | null>;
  addToCart: (input: AddInput) => Promise<Cart>;
  updateQty: (lineId: string, qty: number) => Promise<Cart>;
  removeLine: (lineId: string) => Promise<Cart>;
  clearCart: () => Promise<Cart>;
  applyPromo: (code: string) => Promise<Cart>;
  removePromo: () => Promise<Cart>;
  setShipping: (method: string) => Promise<Cart>;
  setCartFromServer: (cart: Cart) => void;
  toggleSaved: (product: Pick<ProductSummary, "id" | "name">) => Promise<void>;
  unsave: (productId: number) => Promise<void>;
};

const StoreContext = React.createContext<Store | null>(null);

export function useStore(): Store {
  const s = React.useContext(StoreContext);
  if (!s) throw new Error("useStore must be used inside StoreProvider");
  return s;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "Something went wrong. Please try again.";
}

export function StoreProvider({ config, children }: { config: Config; children: React.ReactNode }) {
  const [cart, setCart] = React.useState<Cart | null>(null);
  const [pending, setPending] = React.useState(0);
  const [savedIds, setSavedIds] = React.useState<Set<number>>(new Set());
  const [savedLoaded, setSavedLoaded] = React.useState(false);
  const queue = React.useRef<Promise<unknown>>(Promise.resolve());
  const seq = React.useRef(0);
  const savedQueue = React.useRef<Promise<unknown>>(Promise.resolve());

  // Every cart request runs in order; only the response to the latest one is applied,
  // so optimistic edits are reconciled with the server without flicker.
  const mutate = React.useCallback(
    (request: () => Promise<Cart>, optimistic?: (c: Cart) => Cart): Promise<Cart> => {
      const mine = ++seq.current;
      if (optimistic) setCart((c) => (c ? optimistic(c) : c));
      setPending((n) => n + 1);
      const run = queue.current.then(request).then(
        (server) => {
          if (mine === seq.current) setCart(server);
          return server;
        },
        async (err) => {
          try {
            const fresh = await api.cart();
            if (mine === seq.current) setCart(fresh);
          } catch {
            /* keep current state */
          }
          throw err;
        },
      );
      const settled = run.finally(() => setPending((n) => n - 1));
      queue.current = settled.catch(() => undefined);
      return settled;
    },
    [],
  );

  const refreshCart = React.useCallback(
    () => mutate(() => api.cart()).catch(() => null),
    [mutate],
  );

  React.useEffect(() => {
    void refreshCart();
    api
      .wishlist()
      .then((items) => {
        setSavedIds(new Set(items.map((p) => p.id)));
        setSavedLoaded(true);
      })
      .catch(() => toast.error("We couldn't load your saved items."));
  }, [refreshCart]);

  const addToCart = React.useCallback(
    ({ variantId, qty, optimistic }: AddInput) =>
      mutate(
        () => api.addToCart(variantId, qty),
        (c) => {
          const existing = c.lines.find((l) => l.variantId === variantId);
          const lines = existing
            ? c.lines.map((l) =>
                l === existing ? { ...l, qty: l.qty + qty, lineTotal: l.unitPrice * (l.qty + qty) } : l,
              )
            : [
                ...c.lines,
                { ...optimistic, id: `tmp-${variantId}`, qty, lineTotal: optimistic.unitPrice * qty },
              ];
          return { ...c, lines };
        },
      ),
    [mutate],
  );

  const updateQty = React.useCallback(
    (lineId: string, qty: number) =>
      mutate(
        () => api.updateLine(lineId, qty),
        (c) => ({
          ...c,
          lines: c.lines.map((l) => (l.id === lineId ? { ...l, qty, lineTotal: l.unitPrice * qty } : l)),
        }),
      ),
    [mutate],
  );

  const removeLine = React.useCallback(
    (lineId: string) =>
      mutate(
        () => api.removeLine(lineId),
        (c) => ({ ...c, lines: c.lines.filter((l) => l.id !== lineId) }),
      ),
    [mutate],
  );

  const clearCart = React.useCallback(
    () => mutate(() => api.clearCart(), (c) => ({ ...c, lines: [], promo: null })),
    [mutate],
  );
  const applyPromo = React.useCallback((code: string) => mutate(() => api.applyPromo(code)), [mutate]);
  const removePromo = React.useCallback(
    () => mutate(() => api.removePromo(), (c) => ({ ...c, promo: null })),
    [mutate],
  );
  const setShipping = React.useCallback(
    (method: string) => mutate(() => api.setShipping(method), (c) => ({ ...c, shippingMethod: method })),
    [mutate],
  );
  const setCartFromServer = React.useCallback((c: Cart) => {
    seq.current++;
    setCart(c);
  }, []);

  const runSaved = React.useCallback((fn: () => Promise<unknown>) => {
    const p = savedQueue.current.then(fn);
    savedQueue.current = p.catch(() => undefined);
    return p;
  }, []);

  const unsave = React.useCallback(
    async (productId: number) => {
      setSavedIds((s) => {
        const n = new Set(s);
        n.delete(productId);
        return n;
      });
      try {
        await runSaved(() => api.unsave(productId));
      } catch (err) {
        setSavedIds((s) => new Set(s).add(productId));
        throw err;
      }
    },
    [runSaved],
  );

  const toggleSaved = React.useCallback(
    async (product: Pick<ProductSummary, "id" | "name">) => {
      const isSaved = savedIds.has(product.id);
      try {
        if (isSaved) {
          await unsave(product.id);
          toast(`Removed ${product.name} from saved items`);
        } else {
          setSavedIds((s) => new Set(s).add(product.id));
          try {
            await runSaved(() => api.save(product.id));
          } catch (err) {
            setSavedIds((s) => {
              const n = new Set(s);
              n.delete(product.id);
              return n;
            });
            throw err;
          }
          toast.success(`Saved ${product.name}`);
        }
      } catch (err) {
        toast.error(errorMessage(err));
      }
    },
    [savedIds, unsave, runSaved],
  );

  const cartCount = cart ? cart.lines.reduce((s, l) => s + l.qty, 0) : 0;

  const value: Store = {
    config,
    bugs: config.bugs === "on",
    cart,
    cartPending: pending > 0,
    cartCount,
    savedIds,
    savedLoaded,
    refreshCart,
    addToCart,
    updateQty,
    removeLine,
    clearCart,
    applyPromo,
    removePromo,
    setShipping,
    setCartFromServer,
    toggleSaved,
    unsave,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}
