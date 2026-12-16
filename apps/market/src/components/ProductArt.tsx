import { Archive, Coffee, CookingPot, Croissant, Shirt, Soup, UtensilsCrossed } from "lucide-react";
import { cn } from "@/lib/utils";

const ICONS: Record<string, typeof CookingPot> = {
  cookware: CookingPot,
  bakeware: Croissant,
  tools: UtensilsCrossed,
  tableware: Soup,
  linens: Shirt,
  storage: Archive,
};

export function ProductArt({
  category,
  hue,
  swatch,
  slug,
  className,
  iconClassName,
}: {
  category: string;
  hue: number;
  swatch?: string | null;
  slug?: string;
  className?: string;
  iconClassName?: string;
}) {
  const Icon = slug?.includes("mug") ? Coffee : (ICONS[category] ?? CookingPot);
  const base = `oklch(0.9 0.04 ${hue})`;
  const deep = `oklch(0.8 0.06 ${hue})`;
  return (
    <div
      aria-hidden="true"
      className={cn("relative flex aspect-square items-center justify-center overflow-hidden rounded-lg", className)}
      style={{ background: `radial-gradient(circle at 30% 25%, ${base}, ${deep})` }}
    >
      <div
        className="absolute inset-x-[18%] bottom-[14%] h-[10%] rounded-[50%] opacity-25 blur-md"
        style={{ background: `oklch(0.35 0.05 ${hue})` }}
      />
      <Icon
        strokeWidth={1.25}
        className={cn("relative size-1/2 drop-shadow-sm", iconClassName)}
        style={{ color: swatch ?? `oklch(0.38 0.07 ${hue})` }}
      />
    </div>
  );
}
