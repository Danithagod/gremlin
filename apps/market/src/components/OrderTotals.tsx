import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { money, plural } from "@/lib/format";
import type { Totals } from "@/lib/types";

export function OrderTotals({
  totals,
  itemCount,
  promoCode,
  shippingLabel,
  pending,
  taxRate,
}: {
  totals: Totals;
  itemCount: number;
  promoCode?: string | null;
  shippingLabel: string;
  pending?: boolean;
  taxRate: number;
}) {
  const value = (text: string, testid: string) =>
    pending ? (
      <Skeleton className="h-4 w-16" aria-label="Updating" />
    ) : (
      <span className="tabular" data-testid={testid}>
        {text}
      </span>
    );
  return (
    <dl className="grid gap-2.5 text-sm" aria-busy={pending || undefined} aria-label="Order summary">
      <div className="flex items-center justify-between">
        <dt className="text-muted-foreground">Subtotal ({plural(itemCount, "item")})</dt>
        <dd>{value(money(totals.subtotal), "subtotal")}</dd>
      </div>
      {promoCode ? (
        <div className="flex items-center justify-between">
          <dt className="text-muted-foreground">Discount ({promoCode})</dt>
          <dd className="text-success">{value(`−${money(totals.discount)}`, "discount")}</dd>
        </div>
      ) : null}
      <div className="flex items-center justify-between">
        <dt className="text-muted-foreground">Shipping ({shippingLabel})</dt>
        <dd>{value(totals.shipping === 0 ? "Free" : money(totals.shipping), "shipping")}</dd>
      </div>
      <div className="flex items-center justify-between">
        <dt className="text-muted-foreground">Tax ({(taxRate * 100).toFixed(2)}%)</dt>
        <dd>{value(money(totals.tax), "tax")}</dd>
      </div>
      <Separator className="my-1" />
      <div className="flex items-center justify-between text-base font-semibold">
        <dt>Total</dt>
        <dd>{value(money(totals.total), "total")}</dd>
      </div>
    </dl>
  );
}
