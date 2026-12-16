import { Link } from "react-router-dom";
import { ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ProductArt } from "@/components/ProductArt";
import { useStore } from "@/lib/store";
import { money, plural } from "@/lib/format";

export function CartSheet() {
  const { cart, cartCount, cartPending } = useStore();
  const lines = cart?.lines ?? [];
  const lineSum = lines.reduce((s, l) => s + l.lineTotal, 0);
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" className="relative gap-2" aria-label={cart ? `Cart, ${plural(cartCount, "item")}` : "Cart"}>
          <ShoppingBag />
          <span className="hidden sm:inline">Cart</span>
          {cart ? (
            <span
              className="tabular inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground"
              data-testid="cart-count"
            >
              {cartCount}
            </span>
          ) : null}
        </Button>
      </SheetTrigger>
      <SheetContent aria-describedby="cart-sheet-desc">
        <SheetHeader>
          <SheetTitle className="font-serif text-xl">Your cart</SheetTitle>
          <SheetDescription id="cart-sheet-desc">{plural(cartCount, "item")} in your cart</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-4">
          {lines.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Your cart is empty.</p>
          ) : (
            <ul className="grid gap-4" aria-label="Cart items">
              {lines.map((l) => (
                <li key={l.id} className="flex gap-3">
                  <ProductArt category={l.category} hue={l.hue} swatch={l.swatch} slug={l.slug} className="size-16 shrink-0" />
                  <div className="flex min-w-0 flex-1 flex-col text-sm">
                    <span className="font-medium">{l.name}</span>
                    {l.variantLabel ? (
                      <span className="text-muted-foreground">
                        {l.optionName}: {l.variantLabel}
                      </span>
                    ) : null}
                    <span className="text-muted-foreground">Qty {l.qty}</span>
                  </div>
                  <span className="tabular text-sm font-medium">{money(l.lineTotal)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <SheetFooter className="border-t">
          <div className="flex items-center justify-between text-sm font-semibold">
            <span>Subtotal</span>
            <span className="tabular">{cartPending && !cart ? "…" : money(lineSum)}</span>
          </div>
          <p className="text-xs text-muted-foreground">Shipping, discounts and tax are calculated in your cart.</p>
          <Separator />
          <SheetClose asChild>
            <Button asChild variant="outline">
              <Link to="/cart">View cart</Link>
            </Button>
          </SheetClose>
          <SheetClose asChild>
            <Button asChild disabled={lines.length === 0}>
              <Link to="/checkout" aria-disabled={lines.length === 0}>
                Checkout
              </Link>
            </Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
