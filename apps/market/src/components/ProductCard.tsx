import { Link } from "react-router-dom";
import { Heart, Star } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProductArt } from "@/components/ProductArt";
import { errorMessage, useStore } from "@/lib/store";
import { money } from "@/lib/format";
import type { ProductSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

export function StockNote({ stock, className }: { stock: number; className?: string }) {
  if (stock <= 0) return <span className={cn("text-xs font-medium text-destructive", className)}>Out of stock</span>;
  if (stock <= 5) return <span className={cn("text-xs font-medium text-primary", className)}>Only {stock} left</span>;
  return null;
}

export function ProductCard({ product, extra }: { product: ProductSummary; extra?: React.ReactNode }) {
  const { savedIds, toggleSaved, addToCart } = useStore();
  const saved = savedIds.has(product.id);
  const single = product.variantCount === 1;

  const quickAdd = async () => {
    try {
      await addToCart({
        variantId: product.defaultVariantId,
        qty: 1,
        optimistic: {
          productId: product.id,
          slug: product.slug,
          name: product.name,
          category: product.category,
          hue: product.hue,
          variantId: product.defaultVariantId,
          variantLabel: null,
          optionName: null,
          swatch: null,
          unitPrice: product.price,
          stock: product.stock,
        },
      });
      toast.success(`Added ${product.name} to your cart`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <article
      aria-label={product.name}
      className="group relative flex flex-col gap-3 rounded-xl border bg-card p-3 shadow-xs transition-shadow hover:shadow-md"
    >
      <div className="relative">
        <Link to={`/product/${product.slug}`} tabIndex={-1} aria-hidden="true">
          <ProductArt category={product.category} hue={product.hue} slug={product.slug} />
        </Link>
        {product.badge ? (
          <Badge variant="secondary" className="absolute top-2 left-2 bg-card/90">
            {product.badge}
          </Badge>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="secondary"
              className="absolute top-2 right-2 rounded-full bg-card/90"
              aria-label={`Save ${product.name}`}
              aria-pressed={saved}
              onClick={() => void toggleSaved(product)}
            >
              <Heart className={cn(saved && "fill-primary text-primary")} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{saved ? "Saved" : "Save for later"}</TooltipContent>
        </Tooltip>
      </div>
      <div className="flex flex-1 flex-col gap-1 px-1">
        <p className="text-xs text-muted-foreground">{product.categoryName}</p>
        <h3 className="font-sans text-sm leading-snug font-medium">
          <Link to={`/product/${product.slug}`} className="hover:underline">
            {product.name}
          </Link>
        </h3>
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Star className="size-3.5 fill-oak text-oak" aria-hidden="true" />
          <span>
            {product.rating.toFixed(1)} ({product.reviews} reviews)
          </span>
        </div>
        <div className="mt-auto flex items-end justify-between gap-2 pt-2">
          <div className="flex flex-col">
            <span className="tabular font-semibold" data-testid="card-price">
              {product.priceVaries ? `From ${money(product.price)}` : money(product.price)}
            </span>
            <StockNote stock={product.stock} />
          </div>
          {single ? (
            <Button
              size="sm"
              variant="outline"
              disabled={product.stock <= 0}
              onClick={() => void quickAdd()}
              aria-label={`Add ${product.name} to cart`}
            >
              Add
            </Button>
          ) : (
            <Button size="sm" variant="outline" asChild>
              <Link to={`/product/${product.slug}`} aria-label={`Choose options for ${product.name}`}>
                Options
              </Link>
            </Button>
          )}
        </div>
        {extra}
      </div>
    </article>
  );
}
