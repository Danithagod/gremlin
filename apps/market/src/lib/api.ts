import type {
  Cart,
  Category,
  CheckoutForm,
  Config,
  Order,
  OrderSummary,
  ProductDetail,
  ProductPage,
  ProductSummary,
} from "./types";

const MODE_KEY = "thimbleoak.bugs";

function initMode(): string | null {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("bugs");
    if (fromUrl === "on" || fromUrl === "off") {
      sessionStorage.setItem(MODE_KEY, fromUrl);
      return fromUrl;
    }
    const stored = sessionStorage.getItem(MODE_KEY);
    return stored === "on" || stored === "off" ? stored : null;
  } catch {
    return null;
  }
}

const mode = initMode();

export class ApiError extends Error {
  status: number;
  fields?: Record<string, string>;
  constructor(status: number, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

function withMode(path: string): string {
  if (!mode) return path;
  return `${path}${path.includes("?") ? "&" : "?"}bugs=${mode}`;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(withMode(path), {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "We couldn't reach the store. Check your connection and try again.");
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; fields?: Record<string, string> };
    throw new ApiError(res.status, d.error ?? `Request failed (${res.status}).`, d.fields);
  }
  return data as T;
}

export const api = {
  config: () => request<Config>("GET", "/api/config"),
  categories: () => request<Category[]>("GET", "/api/categories"),
  products: (params: URLSearchParams) => request<ProductPage>("GET", `/api/products?${params.toString()}`),
  product: (slug: string) => request<ProductDetail>("GET", `/api/products/${encodeURIComponent(slug)}`),
  cart: () => request<Cart>("GET", "/api/cart"),
  addToCart: (variantId: string, qty: number) => request<Cart>("POST", "/api/cart/items", { variantId, qty }),
  updateLine: (lineId: string, qty: number) => request<Cart>("PATCH", `/api/cart/items/${lineId}`, { qty }),
  removeLine: (lineId: string) => request<Cart>("DELETE", `/api/cart/items/${lineId}`),
  clearCart: () => request<Cart>("POST", "/api/cart/clear"),
  applyPromo: (code: string) => request<Cart>("POST", "/api/cart/promo", { code }),
  removePromo: () => request<Cart>("DELETE", "/api/cart/promo"),
  setShipping: (method: string) => request<Cart>("PUT", "/api/cart/shipping", { method }),
  orders: () => request<OrderSummary[]>("GET", "/api/orders"),
  order: (id: string) => request<Order>("GET", `/api/orders/${encodeURIComponent(id)}`),
  placeOrder: (form: CheckoutForm) => request<Order>("POST", "/api/orders", form),
  wishlist: () => request<ProductSummary[]>("GET", "/api/wishlist"),
  save: (productId: number) => request<{ ok: true }>("POST", "/api/wishlist", { productId }),
  unsave: (productId: number) => request<{ ok: true }>("DELETE", `/api/wishlist/${productId}`),
};
