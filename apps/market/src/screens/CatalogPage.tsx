import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ProductCard } from "@/components/ProductCard";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/store";
import type { Category, ProductSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 12;
const SORT_OPTIONS = [
  { value: "featured", label: "Featured" },
  { value: "price-asc", label: "Price: low to high" },
  { value: "price-desc", label: "Price: high to low" },
  { value: "rating", label: "Top rated" },
];
const MAX_OPTIONS = [
  { value: "any", label: "Any price" },
  { value: "25", label: "Under $25" },
  { value: "50", label: "Under $50" },
  { value: "100", label: "Under $100" },
  { value: "150", label: "Under $150" },
];

export function CatalogPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const category = params.get("category") ?? "";
  const sort = SORT_OPTIONS.some((o) => o.value === params.get("sort")) ? (params.get("sort") as string) : "featured";
  const max = MAX_OPTIONS.some((o) => o.value === params.get("max")) ? (params.get("max") as string) : "any";
  const inStock = params.get("instock") === "1";

  const [categories, setCategories] = React.useState<Category[] | null>(null);
  const [items, setItems] = React.useState<ProductSummary[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [exhausted, setExhausted] = React.useState(false);
  const [search, setSearch] = React.useState(q);
  const reqId = React.useRef(0);

  React.useEffect(() => {
    api.categories().then(setCategories).catch((err) => toast.error(errorMessage(err)));
  }, []);

  // keep the search box in sync with the URL (back/forward, links)
  React.useEffect(() => setSearch((s) => (s.trim() === q ? s : q)), [q]);

  const update = React.useCallback(
    (patch: Record<string, string | null>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v == null || v === "") next.delete(k);
            else next.set(k, v);
          }
          next.delete("bugs");
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  // debounce typing into the URL
  React.useEffect(() => {
    if (search.trim() === q) return;
    const t = window.setTimeout(() => update({ q: search.trim() || null }), 350);
    return () => window.clearTimeout(t);
  }, [search, q, update]);

  const query = React.useCallback(
    (offset: number) => {
      const p = new URLSearchParams();
      if (q) p.set("q", q);
      if (category) p.set("category", category);
      if (sort !== "featured") p.set("sort", sort);
      if (max !== "any") p.set("max", max);
      if (inStock) p.set("inStock", "1");
      p.set("offset", String(offset));
      p.set("limit", String(PAGE_SIZE));
      return p;
    },
    [q, category, sort, max, inStock],
  );

  React.useEffect(() => {
    const mine = ++reqId.current;
    setLoading(true);
    setExhausted(false);
    api
      .products(query(0))
      .then((page) => {
        if (mine !== reqId.current) return;
        setItems(page.items);
        setTotal(page.total);
        setExhausted(page.items.length < PAGE_SIZE);
      })
      .catch((err) => mine === reqId.current && toast.error(errorMessage(err)))
      .finally(() => mine === reqId.current && setLoading(false));
  }, [query]);

  const loadMore = async () => {
    const mine = reqId.current;
    setLoadingMore(true);
    try {
      const page = await api.products(query(items.length));
      if (mine !== reqId.current) return;
      setItems((prev) => [...prev, ...page.items]);
      setTotal(page.total);
      if (page.items.length < PAGE_SIZE) setExhausted(true);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  };

  const activeCategory = categories?.find((c) => c.slug === category);
  const heading = activeCategory?.name ?? "All products";
  const hasMore = !exhausted && items.length < total;
  const filtersActive = Boolean(q || category || max !== "any" || inStock);

  return (
    <div className="grid gap-8 md:grid-cols-[13rem_1fr]">
      <aside className="flex flex-col gap-6" aria-label="Filters">
        <nav aria-label="Categories">
          <h2 className="mb-2 font-sans text-xs font-semibold tracking-wider text-muted-foreground uppercase">Categories</h2>
          <ul className="grid gap-0.5">
            <li>
              <CategoryLink active={!category} onClick={() => update({ category: null })}>
                All products
              </CategoryLink>
            </li>
            {categories
              ? categories.map((c) => (
                  <li key={c.slug}>
                    <CategoryLink active={category === c.slug} onClick={() => update({ category: c.slug })}>
                      {c.name}
                    </CategoryLink>
                  </li>
                ))
              : Array.from({ length: 6 }, (_, i) => (
                  <li key={i}>
                    <Skeleton className="my-1 h-6 w-32" />
                  </li>
                ))}
          </ul>
        </nav>
        <div className="grid gap-2">
          <Label htmlFor="max-price">Max price</Label>
          <Select value={max} onValueChange={(v) => update({ max: v === "any" ? null : v })}>
            <SelectTrigger id="max-price" className="w-full bg-card" aria-label="Max price">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MAX_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="in-stock"
            checked={inStock}
            onCheckedChange={(v) => update({ instock: v === true ? "1" : null })}
          />
          <Label htmlFor="in-stock" className="font-normal">
            In stock only
          </Label>
        </div>
        {filtersActive ? (
          <Button
            variant="ghost"
            size="sm"
            className="justify-start px-2"
            onClick={() => {
              setSearch("");
              update({ q: null, category: null, max: null, instock: null });
            }}
          >
            <X /> Clear filters
          </Button>
        ) : null}
      </aside>

      <section aria-labelledby="catalog-heading" className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 id="catalog-heading" className="text-3xl font-semibold">
              {heading}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground" aria-live="polite" data-testid="result-count">
              {loading ? "Loading products…" : `${total} ${total === 1 ? "product" : "products"}${q ? ` matching “${q}”` : ""}`}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="search">Search</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="search"
                  type="search"
                  placeholder="Search products"
                  className="w-56 bg-card pl-8"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") update({ q: search.trim() || null });
                  }}
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sort">Sort by</Label>
              <Select value={sort} onValueChange={(v) => update({ sort: v === "featured" ? null : v })}>
                <SelectTrigger id="sort" className="w-48 bg-card" aria-label="Sort by">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORT_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3" aria-label="Loading products">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="flex flex-col gap-3 rounded-xl border bg-card p-3">
                <Skeleton className="aspect-square w-full" />
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/3" />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed bg-card p-10 text-center">
            <p className="font-medium">No products match those filters.</p>
            <p className="mt-1 text-sm text-muted-foreground">Try a different search or clear the filters.</p>
            <Button className="mt-4" variant="outline" asChild>
              <Link to="/" onClick={() => setSearch("")}>
                Show all products
              </Link>
            </Button>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-4 lg:grid-cols-3" aria-label="Products">
            {items.map((p) => (
              <li key={p.id} className="flex">
                <div className="w-full">
                  <ProductCard product={p} />
                </div>
              </li>
            ))}
          </ul>
        )}

        {!loading && items.length > 0 ? (
          <div className="flex flex-col items-center gap-3 pb-4">
            <p className="text-sm text-muted-foreground" data-testid="showing-count">
              Showing {items.length} of {total}
            </p>
            {hasMore ? (
              <Button variant="outline" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function CategoryLink({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "w-full rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent",
        active ? "bg-accent font-medium text-foreground" : "text-muted-foreground",
      )}
    >
      {children}
    </button>
  );
}
