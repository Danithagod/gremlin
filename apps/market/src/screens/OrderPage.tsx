import * as React from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { CircleCheck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { OrderTotals } from "@/components/OrderTotals";
import { api, ApiError } from "@/lib/api";
import { formatDate, money } from "@/lib/format";
import { errorMessage, useStore } from "@/lib/store";
import type { Order } from "@/lib/types";
import { NotFoundPage } from "./NotFoundPage";

export function OrderPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const placed = Boolean((location.state as { placed?: boolean } | null)?.placed);
  const { config } = useStore();
  const [order, setOrder] = React.useState<Order | null>(null);
  const [missing, setMissing] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    setOrder(null);
    setMissing(false);
    api
      .order(id)
      .then((o) => live && setOrder(o))
      .catch((err) => {
        if (!live) return;
        if (err instanceof ApiError && err.status === 404) setMissing(true);
        else toast.error(errorMessage(err));
      });
    return () => {
      live = false;
    };
  }, [id]);

  if (missing) return <NotFoundPage what="order" />;
  if (!order) {
    return (
      <div className="flex flex-col gap-4" aria-label="Loading order">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        {placed ? (
          <p className="flex items-center gap-2 text-sm font-medium text-success">
            <CircleCheck className="size-4" aria-hidden="true" /> Thank you — your order is confirmed.
          </p>
        ) : null}
        <h1 className="text-3xl font-semibold">Order {order.id}</h1>
        <p className="text-sm text-muted-foreground">
          Placed {formatDate(order.createdAt)} · <Badge variant="secondary">{order.status}</Badge> · Confirmation sent to{" "}
          {order.email}
        </p>
      </div>
      <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-6">
          <div className="rounded-xl border bg-card">
            <Table aria-label="Items in this order">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Item</TableHead>
                  <TableHead className="text-right">Price</TableHead>
                  <TableHead className="text-center">Qty</TableHead>
                  <TableHead className="pr-4 text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.lines.map((l, i) => (
                  <TableRow key={i}>
                    <TableCell className="pl-4 whitespace-normal">
                      <Link to={`/product/${l.slug}`} className="font-medium hover:underline">
                        {l.name}
                      </Link>
                      {l.variantLabel ? <span className="text-muted-foreground"> — {l.variantLabel}</span> : null}
                    </TableCell>
                    <TableCell className="tabular text-right">{money(l.unitPrice)}</TableCell>
                    <TableCell className="tabular text-center">{l.qty}</TableCell>
                    <TableCell className="tabular pr-4 text-right">{money(l.lineTotal)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Card className="gap-3">
              <CardHeader>
                <CardTitle className="text-sm">Shipping to</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                <address className="not-italic">
                  {order.address.name}
                  <br />
                  {order.address.address}
                  <br />
                  {order.address.city}, {order.address.state} {order.address.zip}
                </address>
              </CardContent>
            </Card>
            <Card className="gap-3">
              <CardHeader>
                <CardTitle className="text-sm">Delivery</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                {order.shippingMethod.label} · {order.shippingMethod.eta}
              </CardContent>
            </Card>
          </div>
        </div>
        <Card className="h-fit gap-4">
          <CardHeader>
            <CardTitle className="font-serif text-xl">Payment summary</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <OrderTotals
              totals={order.totals}
              itemCount={order.itemCount}
              promoCode={order.promo}
              shippingLabel={order.shippingMethod.label}
              taxRate={config.taxRate}
            />
            <Button asChild variant="outline">
              <Link to="/account">View order history</Link>
            </Button>
            <Button asChild variant="ghost">
              <Link to="/">Continue shopping</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
