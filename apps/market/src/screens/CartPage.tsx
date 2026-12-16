import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { ShoppingBag, Tag, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { OrderTotals } from "@/components/OrderTotals";
import { ProductArt } from "@/components/ProductArt";
import { QuantityStepper } from "@/components/QuantityStepper";
import { money } from "@/lib/format";
import { errorMessage, useStore } from "@/lib/store";
import type { CartLine } from "@/lib/types";

export function lineName(l: Pick<CartLine, "name" | "variantLabel">) {
  return l.variantLabel ? `${l.name} (${l.variantLabel})` : l.name;
}

export function CartPage() {
  const { cart, cartPending, refreshCart, updateQty, removeLine, clearCart, applyPromo, removePromo, config } = useStore();
  const navigate = useNavigate();
  const [code, setCode] = React.useState("");
  const [applying, setApplying] = React.useState(false);
  const [clearOpen, setClearOpen] = React.useState(false);

  React.useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  if (!cart) return <CartSkeleton />;

  const method = config.shippingMethods.find((m) => m.id === cart.shippingMethod) ?? config.shippingMethods[0];

  if (cart.lines.length === 0) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
        <ShoppingBag className="size-10 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-3xl font-semibold">Your cart is empty</h1>
        <p className="text-muted-foreground">Find something you'll reach for every day.</p>
        <Button asChild>
          <Link to="/">Continue shopping</Link>
        </Button>
      </div>
    );
  }

  const changeQty = async (line: CartLine, qty: number) => {
    try {
      await updateQty(line.id, qty);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const remove = async (line: CartLine) => {
    try {
      await removeLine(line.id);
      toast(`Removed ${lineName(line)} from your cart`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const submitPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = code.trim();
    if (!value) {
      toast.error("Enter a promo code.");
      return;
    }
    setApplying(true);
    try {
      const next = await applyPromo(value);
      setCode("");
      toast.success(`${next.promo?.code} applied`, { description: next.promo?.label });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">Your cart</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            <span className="tabular">{cart.lines.reduce((s, l) => s + l.qty, 0)}</span> items
          </p>
        </div>
        <Dialog open={clearOpen} onOpenChange={setClearOpen}>
          <DialogTrigger asChild>
            <Button variant="ghost" size="sm">
              <Trash2 /> Clear cart
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Clear your cart?</DialogTitle>
              <DialogDescription>This removes every item and any promo code from your cart.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">Keep items</Button>
              </DialogClose>
              <Button
                variant="destructive"
                onClick={async () => {
                  setClearOpen(false);
                  try {
                    await clearCart();
                    toast("Your cart is now empty");
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                }}
              >
                Clear cart
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
        <div className="rounded-xl border bg-card">
          <Table aria-label="Cart items">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Product</TableHead>
                <TableHead className="text-right">Price</TableHead>
                <TableHead className="text-center">Quantity</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">Remove</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cart.lines.map((l) => (
                <TableRow key={l.id} data-testid="cart-line">
                  <TableCell className="pl-4">
                    <div className="flex items-center gap-3">
                      <ProductArt category={l.category} hue={l.hue} swatch={l.swatch} slug={l.slug} className="size-14 shrink-0" />
                      <div className="flex flex-col whitespace-normal">
                        <Link to={`/product/${l.slug}`} className="font-medium hover:underline">
                          {l.name}
                        </Link>
                        {l.variantLabel ? (
                          <span className="text-xs text-muted-foreground">
                            {l.optionName}: {l.variantLabel}
                          </span>
                        ) : null}
                        {l.stock <= 5 ? <span className="text-xs text-primary">Only {l.stock} left</span> : null}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="tabular text-right">{money(l.unitPrice)}</TableCell>
                  <TableCell className="text-center">
                    <QuantityStepper
                      label={`Quantity for ${lineName(l)}`}
                      value={l.qty}
                      max={Math.max(l.qty, l.stock)}
                      disabled={l.id.startsWith("tmp-")}
                      onChange={(n) => void changeQty(l, n)}
                      onInvalid={(m) => toast.error(m)}
                    />
                  </TableCell>
                  <TableCell className="tabular text-right font-medium" data-testid="line-total">
                    {money(l.lineTotal)}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${lineName(l)}`}
                      disabled={l.id.startsWith("tmp-")}
                      onClick={() => void remove(l)}
                    >
                      <X />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <Card className="h-fit gap-4">
          <CardHeader>
            <CardTitle className="font-serif text-xl">Order summary</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {cart.promo ? (
              <div className="flex items-start justify-between gap-2 rounded-lg bg-muted px-3 py-2">
                <div className="flex flex-col gap-0.5 text-sm">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Tag className="size-3.5" aria-hidden="true" />
                    <Badge variant="outline">{cart.promo.code}</Badge>
                  </span>
                  <span className="text-muted-foreground">{cart.promo.label}</span>
                  {cart.promo.note ? <span className="text-xs text-primary">{cart.promo.note}</span> : null}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove promo code ${cart.promo.code}`}
                  onClick={async () => {
                    try {
                      await removePromo();
                      toast("Promo code removed");
                    } catch (err) {
                      toast.error(errorMessage(err));
                    }
                  }}
                >
                  Remove
                </Button>
              </div>
            ) : (
              <form className="grid gap-1.5" onSubmit={submitPromo} noValidate>
                <Label htmlFor="promo">Promo code</Label>
                <div className="flex gap-2">
                  <Input
                    id="promo"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Enter code"
                    autoComplete="off"
                    className="uppercase placeholder:normal-case"
                  />
                  <Button type="submit" variant="outline" disabled={applying}>
                    {applying ? "Applying…" : "Apply"}
                  </Button>
                </div>
              </form>
            )}
            <OrderTotals
              totals={cart.totals}
              itemCount={cart.lines.reduce((s, l) => s + l.qty, 0)}
              promoCode={cart.promo?.code}
              shippingLabel={method.label}
              pending={cartPending}
              taxRate={config.taxRate}
            />
            {!cartPending ? (
              <p className="text-xs text-muted-foreground" data-testid="free-shipping">
                {cart.freeShippingRemaining > 0
                  ? `Add ${money(cart.freeShippingRemaining)} more for free standard shipping.`
                  : "Your order qualifies for free standard shipping."}
              </p>
            ) : null}
          </CardContent>
          <CardFooter className="flex-col gap-2">
            <Button className="w-full" size="lg" onClick={() => navigate("/checkout")} disabled={cartPending}>
              Checkout
            </Button>
            <Button className="w-full" variant="ghost" asChild>
              <Link to="/">Continue shopping</Link>
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}

function CartSkeleton() {
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_22rem]" aria-label="Loading cart">
      <div className="flex flex-col gap-3">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
      <Skeleton className="h-72 w-full" />
    </div>
  );
}
