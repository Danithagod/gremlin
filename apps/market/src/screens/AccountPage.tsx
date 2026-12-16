import * as React from "react";
import { Link } from "react-router-dom";
import { Package } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { formatDate, money, plural } from "@/lib/format";
import { errorMessage, useStore } from "@/lib/store";
import type { Order, OrderSummary } from "@/lib/types";

export function AccountPage() {
  const { savedIds, savedLoaded } = useStore();
  const [orders, setOrders] = React.useState<OrderSummary[] | null>(null);
  const [latest, setLatest] = React.useState<Order | null>(null);

  React.useEffect(() => {
    let live = true;
    api
      .orders()
      .then(async (list) => {
        if (!live) return;
        setOrders(list);
        if (list[0]) {
          const o = await api.order(list[0].id);
          if (live) setLatest(o);
        }
      })
      .catch((err) => live && toast.error(errorMessage(err)));
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-3xl font-semibold">Your account</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Shopping as a guest on this device{savedLoaded ? ` · ${plural(savedIds.size, "saved item")}` : ""}
        </p>
      </div>
      <Tabs defaultValue="orders" className="gap-6">
        <TabsList>
          <TabsTrigger value="orders">Orders</TabsTrigger>
          <TabsTrigger value="address">Address</TabsTrigger>
        </TabsList>
        <TabsContent value="orders">
          {!orders ? (
            <div className="grid gap-2" aria-label="Loading orders">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : orders.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card py-14 text-center">
              <Package className="size-8 text-muted-foreground" aria-hidden="true" />
              <p className="font-medium">No orders yet</p>
              <p className="text-sm text-muted-foreground">When you place an order it will show up here.</p>
              <Button asChild variant="outline">
                <Link to="/">Start shopping</Link>
              </Button>
            </div>
          ) : (
            <div className="rounded-xl border bg-card">
              <Table aria-label="Order history">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Order</TableHead>
                    <TableHead>Placed</TableHead>
                    <TableHead>Items</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="pr-4 text-right">
                      <span className="sr-only">Details</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map((o) => (
                    <TableRow key={o.id} data-testid="order-row">
                      <TableCell className="pl-4 font-medium">{o.id}</TableCell>
                      <TableCell>{formatDate(o.createdAt)}</TableCell>
                      <TableCell className="whitespace-normal">
                        {plural(o.itemCount, "item")}
                        <span className="block text-xs text-muted-foreground">{o.firstItem}</span>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{o.status}</Badge>
                      </TableCell>
                      <TableCell className="tabular text-right font-medium" data-testid="order-total">
                        {money(o.total)}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link to={`/order/${o.id}`} aria-label={`View order ${o.id}`}>
                            View
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
        <TabsContent value="address">
          <Card className="max-w-md">
            <CardHeader>
              <CardTitle className="font-serif text-lg">Last shipping address</CardTitle>
              <CardDescription>We use the address from your most recent order.</CardDescription>
            </CardHeader>
            <CardContent className="text-sm">
              {latest ? (
                <address className="not-italic">
                  {latest.address.name}
                  <br />
                  {latest.address.address}
                  <br />
                  {latest.address.city}, {latest.address.state} {latest.address.zip}
                </address>
              ) : (
                <p className="text-muted-foreground">No address on file yet.</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
