import * as React from "react";
import { Link } from "react-router-dom";
import { Heart } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ProductCard } from "@/components/ProductCard";
import { api } from "@/lib/api";
import { plural } from "@/lib/format";
import { errorMessage, useStore } from "@/lib/store";
import type { ProductSummary } from "@/lib/types";

export function SavedPage() {
  const { savedIds, savedLoaded, unsave } = useStore();
  const [items, setItems] = React.useState<ProductSummary[] | null>(null);

  React.useEffect(() => {
    let live = true;
    api
      .wishlist()
      .then((list) => live && setItems(list))
      .catch((err) => live && toast.error(errorMessage(err)));
    return () => {
      live = false;
    };
  }, []);

  // items saved or unsaved elsewhere (header, cards) stay in step with the list
  const visible = items && savedLoaded ? items.filter((p) => savedIds.has(p.id)) : null;

  const remove = async (p: ProductSummary) => {
    try {
      await unsave(p.id);
      toast(`Removed ${p.name} from saved items`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-3xl font-semibold">Saved items</h1>
        <p className="mt-1 text-sm text-muted-foreground" data-testid="saved-count">
          {visible ? plural(visible.length, "item") : "Loading…"}
        </p>
      </div>
      {!visible ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Loading saved items">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="aspect-[3/4] w-full" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card py-14 text-center">
          <Heart className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="font-medium">Nothing saved yet</p>
          <p className="text-sm text-muted-foreground">Tap the heart on any product to keep it here.</p>
          <Button asChild variant="outline">
            <Link to="/">Browse the shop</Link>
          </Button>
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Saved products">
          {visible.map((p) => (
            <li key={p.id}>
              <ProductCard
                product={p}
                extra={
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mt-1 text-muted-foreground"
                    onClick={() => void remove(p)}
                    aria-label={`Remove ${p.name} from saved items`}
                  >
                    Remove
                  </Button>
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
