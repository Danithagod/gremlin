import * as React from "react";
import { Link, useParams } from "react-router-dom";
import { Check, ChevronRight, Heart, Star, Truck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { ProductArt } from "@/components/ProductArt";
import { ProductCard } from "@/components/ProductCard";
import { QuantityStepper } from "@/components/QuantityStepper";
import { api, ApiError } from "@/lib/api";
import { money, moneyShort, stockText } from "@/lib/format";
import { errorMessage, useStore } from "@/lib/store";
import type { ProductDetail } from "@/lib/types";
import { cn } from "@/lib/utils";
import { NotFoundPage } from "./NotFoundPage";

export function ProductPage() {
  const { slug = "" } = useParams();
  const { bugs, addToCart, savedIds, toggleSaved, config } = useStore();
  const [product, setProduct] = React.useState<ProductDetail | null>(null);
  const [missing, setMissing] = React.useState(false);
  const [variantId, setVariantId] = React.useState<string>("");
  const [shownStock, setShownStock] = React.useState(0);
  const [qty, setQty] = React.useState(1);
  const [adding, setAdding] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    setProduct(null);
    setMissing(false);
    api
      .product(slug)
      .then((p) => {
        if (!live) return;
        setProduct(p);
        setVariantId(p.variants[0].id);
        setShownStock(p.variants[0].stock);
        setQty(1);
      })
      .catch((err) => {
        if (!live) return;
        if (err instanceof ApiError && err.status === 404) setMissing(true);
        else toast.error(errorMessage(err));
      });
    return () => {
      live = false;
    };
  }, [slug]);

  if (missing) return <NotFoundPage what="product" />;
  if (!product) return <ProductSkeleton />;

  const variant = product.variants.find((x) => x.id === variantId) ?? product.variants[0];
  const stock = shownStock;
  const saved = savedIds.has(product.id);

  const chooseVariant = (id: string) => {
    setVariantId(id);
    setQty(1);
    const next = product.variants.find((x) => x.id === id);
    if (next && !bugs) setShownStock(next.stock);
  };

  const add = async () => {
    setAdding(true);
    try {
      await addToCart({
        variantId: variant.id,
        qty,
        optimistic: {
          productId: product.id,
          slug: product.slug,
          name: product.name,
          category: product.category,
          hue: product.hue,
          variantId: variant.id,
          variantLabel: product.variants.length > 1 ? variant.label : null,
          optionName: product.optionName,
          swatch: variant.swatch,
          unitPrice: variant.price,
          stock: variant.stock,
        },
      });
      toast.success("Added to cart", {
        description: `${product.name}${product.variants.length > 1 ? ` (${variant.label})` : ""} × ${qty}`,
      });
      setQty(1);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="flex flex-col gap-12">
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <ol className="flex flex-wrap items-center gap-1">
          <li>
            <Link to="/" className="hover:text-foreground">
              Shop
            </Link>
          </li>
          <ChevronRight className="size-3.5" aria-hidden="true" />
          <li>
            <Link to={`/?category=${product.category}`} className="hover:text-foreground">
              {product.categoryName}
            </Link>
          </li>
          <ChevronRight className="size-3.5" aria-hidden="true" />
          <li aria-current="page" className="text-foreground">
            {product.name}
          </li>
        </ol>
      </nav>

      <div className="grid gap-10 md:grid-cols-2">
        <ProductArt
          category={product.category}
          hue={product.hue}
          swatch={variant.swatch}
          slug={product.slug}
          className="rounded-2xl border"
        />
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            {product.badge ? <Badge variant="secondary">{product.badge}</Badge> : null}
            <h1 className="text-3xl font-semibold md:text-4xl">{product.name}</h1>
            <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Star className="size-4 fill-oak text-oak" aria-hidden="true" />
              <span>
                {product.rating.toFixed(1)} out of 5 · {product.reviews} reviews
              </span>
            </div>
          </div>
          <p className="tabular text-2xl font-semibold" data-testid="product-price">
            {money(variant.price)}
          </p>
          <p className="text-muted-foreground">{product.description}</p>

          {product.variants.length > 1 ? (
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">
                {product.optionName}: <span className="font-normal text-muted-foreground">{variant.label}</span>
              </legend>
              <RadioGroup
                value={variant.id}
                onValueChange={chooseVariant}
                className="flex flex-wrap gap-2"
                aria-label={product.optionName ?? "Option"}
              >
                {product.variants.map((x) => (
                  <Label
                    key={x.id}
                    htmlFor={`v-${x.id}`}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm font-normal transition-colors hover:bg-accent",
                      x.id === variant.id && "border-primary ring-1 ring-primary",
                      x.stock <= 0 && "text-muted-foreground",
                    )}
                  >
                    <RadioGroupItem id={`v-${x.id}`} value={x.id} />
                    {x.swatch ? (
                      <span className="size-4 rounded-full border" style={{ background: x.swatch }} aria-hidden="true" />
                    ) : null}
                    {x.label}
                    {x.price !== product.price ? (
                      <span className="tabular text-xs text-muted-foreground">{money(x.price)}</span>
                    ) : null}
                  </Label>
                ))}
              </RadioGroup>
            </fieldset>
          ) : null}

          <p
            className={cn("text-sm font-medium", stock <= 0 ? "text-destructive" : stock <= 5 ? "text-primary" : "text-success")}
            data-testid="stock"
            aria-live="polite"
          >
            {stockText(stock)}
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <QuantityStepper
              label="Quantity"
              value={qty}
              max={Math.max(1, stock)}
              disabled={stock <= 0}
              onChange={setQty}
              onInvalid={(m) => toast.error(m)}
            />
            <Button size="lg" className="min-w-40" disabled={stock <= 0 || adding} onClick={() => void add()}>
              {stock <= 0 ? "Out of stock" : adding ? "Adding…" : "Add to cart"}
            </Button>
            <Button
              size="lg"
              variant="outline"
              aria-pressed={saved}
              aria-label="Save for later"
              onClick={() => void toggleSaved(product)}
            >
              <Heart className={cn(saved && "fill-primary text-primary")} />
              {saved ? "Saved" : "Save"}
            </Button>
          </div>

          <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2.5 text-sm text-muted-foreground">
            <Truck className="size-4" aria-hidden="true" />
            Free standard shipping on orders of {moneyShort(config.freeShippingThreshold)}+ after discounts.
          </div>

          <Separator />
          <div>
            <h2 className="mb-2 font-sans text-sm font-semibold">Details</h2>
            <ul className="grid gap-1.5 text-sm text-muted-foreground">
              {product.details.map((d) => (
                <li key={d} className="flex items-center gap-2">
                  <Check className="size-4 text-success" aria-hidden="true" />
                  {d}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {product.related.length ? (
        <section aria-labelledby="related-heading" className="flex flex-col gap-4">
          <h2 id="related-heading" className="text-2xl font-semibold">
            More in {product.categoryName}
          </h2>
          <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Related products">
            {product.related.map((p) => (
              <li key={p.id}>
                <ProductCard product={p} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ProductSkeleton() {
  return (
    <div className="grid gap-10 md:grid-cols-2" aria-label="Loading product">
      <Skeleton className="aspect-square w-full rounded-2xl" />
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-10 w-64" />
      </div>
    </div>
  );
}
