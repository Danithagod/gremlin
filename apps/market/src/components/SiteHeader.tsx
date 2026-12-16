import { Link, NavLink } from "react-router-dom";
import { ChevronDown, CircleUser, Heart, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CartSheet } from "@/components/CartSheet";
import { useStore } from "@/lib/store";
import { moneyShort } from "@/lib/format";
import { cn } from "@/lib/utils";

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2" aria-label="Thimbleoak home">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="var(--primary)" />
        <path d="M16 6c-4 4-6 8-6 12a6 6 0 0 0 12 0c0-4-2-8-6-12z" fill="var(--primary-foreground)" />
        <path d="M16 12v14" stroke="var(--primary)" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <span className="font-serif text-xl font-semibold tracking-tight">Thimbleoak</span>
    </Link>
  );
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "rounded-md px-3 py-2 text-sm font-medium transition-colors hover:bg-accent",
    isActive ? "text-foreground" : "text-muted-foreground",
  );

export function SiteHeader() {
  const { savedIds, savedLoaded, config } = useStore();
  const savedCount = savedLoaded ? ` (${savedIds.size})` : "";
  return (
    <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur">
      <div className="bg-foreground px-4 py-1.5 text-center text-xs text-background">
        Free standard shipping on orders of {moneyShort(config.freeShippingThreshold)}+ after discounts · New here? Take 10% off with code WELCOME10
      </div>
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4">
        <Logo />
        <nav aria-label="Main" className="ml-4 hidden items-center gap-1 md:flex">
          <NavLink to="/" end className={navClass}>
            Shop
          </NavLink>
          <NavLink to="/saved" className={navClass}>
            Saved<span className="tabular">{savedCount}</span>
          </NavLink>
          <NavLink to="/account" className={navClass}>
            Orders
          </NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="gap-1.5" aria-label="Account menu">
                <CircleUser />
                <span className="hidden sm:inline">Account</span>
                <ChevronDown className="size-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>Guest shopper</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/account">
                  <Package /> Order history
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/saved">
                  <Heart /> Saved items{savedCount}
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <CartSheet />
        </div>
      </div>
    </header>
  );
}
