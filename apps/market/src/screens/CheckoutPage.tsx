import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { Lock, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderTotals } from "@/components/OrderTotals";
import { ProductArt } from "@/components/ProductArt";
import { api, ApiError } from "@/lib/api";
import { money } from "@/lib/format";
import { errorMessage, useStore } from "@/lib/store";
import type { CheckoutForm } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATES: [string, string][] = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"],
  ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"],
  ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"],
  ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"],
  ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"],
  ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"],
  ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"],
  ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"],
  ["PA", "Pennsylvania"], ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"],
  ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"],
  ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

type Field = keyof CheckoutForm;
const EMPTY: CheckoutForm = { email: "", name: "", address: "", city: "", state: "", zip: "" };
const ORDER: Field[] = ["email", "name", "address", "city", "state", "zip"];

function validate(form: CheckoutForm, bugs: boolean): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  const emailRe = bugs ? /^[A-Za-z0-9._-]+@[^\s@]+\.[^\s@]{2,}$/ : /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!form.email.trim()) errors.email = "Enter your email address.";
  else if (!emailRe.test(form.email.trim())) errors.email = "Enter a valid email address.";
  if (!form.name.trim()) errors.name = "Enter your full name.";
  if (!form.address.trim()) errors.address = "Enter a street address.";
  if (!form.city.trim()) errors.city = "Enter a city.";
  if (!form.state) errors.state = "Choose a state.";
  if (!form.zip.trim()) errors.zip = "Enter a ZIP code.";
  else if (!/^\d{5}(-\d{4})?$/.test(form.zip.trim())) errors.zip = "Enter a 5-digit ZIP code.";
  return errors;
}

export function CheckoutPage() {
  const { cart, cartPending, refreshCart, setShipping, config, bugs } = useStore();
  const navigate = useNavigate();
  const [form, setForm] = React.useState<CheckoutForm>(EMPTY);
  const [touched, setTouched] = React.useState<Partial<Record<Field, boolean>>>({});
  const [serverErrors, setServerErrors] = React.useState<Partial<Record<Field, string>>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const refs = React.useRef<Partial<Record<Field, HTMLElement | null>>>({});

  React.useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  const errors = { ...validate(form, bugs), ...serverErrors };
  const shown = (f: Field) => (touched[f] ? errors[f] : undefined);

  const set = (f: Field, value: string) => {
    setForm((prev) => ({ ...prev, [f]: value }));
    setServerErrors((prev) => {
      if (!(f in prev)) return prev;
      const next = { ...prev };
      delete next[f];
      return next;
    });
  };

  if (!cart) {
    return (
      <div className="grid gap-8 lg:grid-cols-[1fr_24rem]" aria-label="Loading checkout">
        <Skeleton className="h-[32rem] w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (cart.lines.length === 0) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
        <ShoppingBag className="size-10 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-3xl font-semibold">Your cart is empty</h1>
        <p className="text-muted-foreground">Add something to your cart before checking out.</p>
        <Button asChild>
          <Link to="/">Continue shopping</Link>
        </Button>
      </div>
    );
  }

  const discounted = cart.totals.subtotal - cart.totals.discount;
  const method = config.shippingMethods.find((m) => m.id === cart.shippingMethod) ?? config.shippingMethods[0];
  const priceFor = (id: string, price: number) =>
    id === "standard" && discounted >= config.freeShippingThreshold ? 0 : price;

  const changeShipping = async (id: string) => {
    try {
      await setShipping(id);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const current = validate(form, bugs);
    setTouched(Object.fromEntries(ORDER.map((f) => [f, true])));
    const first = ORDER.find((f) => current[f]);
    if (first) {
      refs.current[first]?.focus();
      toast.error("Please fix the highlighted fields.");
      return;
    }
    setSubmitting(true);
    try {
      const order = await api.placeOrder({
        email: form.email.trim(),
        name: form.name.trim(),
        address: form.address.trim(),
        city: form.city.trim(),
        state: form.state,
        zip: form.zip.trim(),
      });
      navigate(`/order/${order.id}`, { state: { placed: true } });
      toast.success(`Order ${order.id} placed`, { description: `A confirmation is on its way to ${order.email}.` });
      void refreshCart();
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        setServerErrors(err.fields as Partial<Record<Field, string>>);
      }
      toast.error(errorMessage(err));
      void refreshCart();
    } finally {
      setSubmitting(false);
    }
  };

  const field = (f: Field, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`co-${f}`}>{label}</Label>
      <Input
        id={`co-${f}`}
        ref={(el) => {
          refs.current[f] = el;
        }}
        value={form[f]}
        onChange={(e) => set(f, e.target.value)}
        onBlur={() => setTouched((t) => ({ ...t, [f]: true }))}
        aria-invalid={shown(f) ? true : undefined}
        aria-describedby={shown(f) ? `co-${f}-error` : undefined}
        className="bg-card"
        {...props}
      />
      {shown(f) ? (
        <p id={`co-${f}-error`} className="text-xs font-medium text-destructive" role="alert">
          {shown(f)}
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-3xl font-semibold">Checkout</h1>
        <p className="mt-1 text-sm text-muted-foreground">Guest checkout · no account needed</p>
      </div>
      <form onSubmit={submit} noValidate className="grid gap-8 lg:grid-cols-[1fr_24rem]">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="font-serif text-lg">Contact</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              {field("email", "Email", { type: "email", autoComplete: "email", placeholder: "you@example.com" })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="font-serif text-lg">Shipping address</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              {field("name", "Full name", { autoComplete: "name" })}
              {field("address", "Street address", { autoComplete: "street-address" })}
              <div className="grid gap-4 sm:grid-cols-3">
                {field("city", "City", { autoComplete: "address-level2" })}
                <div className="grid gap-1.5">
                  <Label htmlFor="co-state">State</Label>
                  <Select
                    value={form.state}
                    onValueChange={(v) => {
                      set("state", v);
                      setTouched((t) => ({ ...t, state: true }));
                    }}
                  >
                    <SelectTrigger
                      id="co-state"
                      ref={(el) => {
                        refs.current.state = el;
                      }}
                      className="w-full bg-card"
                      aria-invalid={shown("state") ? true : undefined}
                      aria-describedby={shown("state") ? "co-state-error" : undefined}
                    >
                      <SelectValue placeholder="Select" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {STATES.map(([code, name]) => (
                        <SelectItem key={code} value={code}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {shown("state") ? (
                    <p id="co-state-error" className="text-xs font-medium text-destructive" role="alert">
                      {shown("state")}
                    </p>
                  ) : null}
                </div>
                {field("zip", "ZIP code", { autoComplete: "postal-code", inputMode: "numeric" })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="font-serif text-lg">Shipping method</CardTitle>
            </CardHeader>
            <CardContent>
              <RadioGroup
                value={cart.shippingMethod}
                onValueChange={(v) => void changeShipping(v)}
                aria-label="Shipping method"
                className="gap-2"
              >
                {config.shippingMethods.map((m) => {
                  const price = priceFor(m.id, m.price);
                  return (
                    <Label
                      key={m.id}
                      htmlFor={`ship-${m.id}`}
                      className={cn(
                        "flex cursor-pointer items-center gap-3 rounded-lg border bg-card px-4 py-3 font-normal transition-colors hover:bg-accent",
                        cart.shippingMethod === m.id && "border-primary ring-1 ring-primary",
                      )}
                    >
                      <RadioGroupItem id={`ship-${m.id}`} value={m.id} />
                      <span className="flex flex-1 flex-col">
                        <span className="font-medium">{m.label}</span>
                        <span className="text-xs text-muted-foreground">{m.eta}</span>
                      </span>
                      <span className="tabular text-sm font-medium">{price === 0 ? "Free" : money(price)}</span>
                    </Label>
                  );
                })}
              </RadioGroup>
            </CardContent>
          </Card>
        </div>

        <Card className="h-fit gap-4 lg:sticky lg:top-24">
          <CardHeader>
            <CardTitle className="font-serif text-xl">Order summary</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <ul className="grid gap-3" aria-label="Items in your order">
              {cart.lines.map((l) => (
                <li key={l.id} className="flex items-center gap-3 text-sm">
                  <ProductArt category={l.category} hue={l.hue} swatch={l.swatch} slug={l.slug} className="size-12 shrink-0" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium">{l.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {l.variantLabel ? `${l.variantLabel} · ` : ""}Qty {l.qty}
                    </span>
                  </div>
                  <span className="tabular">{money(l.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <Separator />
            <OrderTotals
              totals={cart.totals}
              itemCount={cart.lines.reduce((s, l) => s + l.qty, 0)}
              promoCode={cart.promo?.code}
              shippingLabel={method.label}
              pending={cartPending}
              taxRate={config.taxRate}
            />
            <Button type="submit" size="lg" className="w-full" disabled={submitting || cartPending}>
              <Lock />
              {submitting ? "Placing order…" : cartPending ? "Updating…" : `Place order · ${money(cart.totals.total)}`}
            </Button>
            <Button variant="ghost" asChild>
              <Link to="/cart">Back to cart</Link>
            </Button>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}
