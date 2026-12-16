export type ProductSummary = {
  id: number;
  slug: string;
  name: string;
  category: string;
  categoryName: string;
  price: number;
  priceVaries: boolean;
  variantCount: number;
  defaultVariantId: string;
  rating: number;
  reviews: number;
  badge: string | null;
  hue: number;
  stock: number;
};

export type Variant = {
  id: string;
  label: string;
  price: number;
  swatch: string | null;
  stock: number;
};

export type ProductDetail = ProductSummary & {
  description: string;
  details: string[];
  optionName: string | null;
  variants: Variant[];
  related: ProductSummary[];
};

export type ProductPage = { items: ProductSummary[]; total: number; offset: number; limit: number };

export type Category = { slug: string; name: string; count: number };

export type CartLine = {
  id: string;
  productId: number;
  slug: string;
  name: string;
  category: string;
  hue: number;
  variantId: string;
  variantLabel: string | null;
  optionName: string | null;
  swatch: string | null;
  unitPrice: number;
  qty: number;
  lineTotal: number;
  stock: number;
};

export type Totals = { subtotal: number; discount: number; shipping: number; tax: number; total: number };

export type Cart = {
  lines: CartLine[];
  itemCount: number;
  promo: { code: string; label: string; note: string | null } | null;
  shippingMethod: string;
  totals: Totals;
  freeShippingRemaining: number;
};

export type ShippingMethod = { id: string; label: string; eta: string; price: number };

export type Config = {
  bugs: "on" | "off";
  taxRate: number;
  freeShippingThreshold: number;
  shippingMethods: ShippingMethod[];
};

export type OrderLine = {
  slug: string;
  name: string;
  hue: number;
  category: string;
  variantLabel: string | null;
  unitPrice: number;
  qty: number;
  lineTotal: number;
};

export type Order = {
  id: string;
  createdAt: string;
  status: string;
  email: string;
  address: { name: string; address: string; city: string; state: string; zip: string };
  shippingMethod: { id: string; label: string; eta: string };
  promo: string | null;
  itemCount: number;
  lines: OrderLine[];
  totals: Totals;
};

export type OrderSummary = {
  id: string;
  createdAt: string;
  itemCount: number;
  status: string;
  total: number;
  firstItem: string;
};

export type CheckoutForm = {
  email: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
};
