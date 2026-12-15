/** Risk classification and the destructive denylist (PRD 9.4). */

export const DESTRUCTIVE_PATTERNS = [
  "delete",
  "remove",
  "destroy",
  "reset",
  "clear all",
  "clear",
  "pay",
  "purchase",
  "place order",
  "checkout",
  "send",
  "publish",
  "log out",
  "logout",
  "sign out",
  "signout",
  "unsubscribe",
  "cancel subscription",
  "empty cart",
];

export function isDestructiveName(name: string): boolean {
  const n = name.toLowerCase().replace(/\s+/g, " ").trim();
  return DESTRUCTIVE_PATTERNS.some((p) => n === p || n.includes(p));
}

export type RiskClass = "safe" | "destructive" | "external" | "unknown";

export function classifyRisk(args: {
  name: string;
  href?: string;
  allowedOrigins: string[];
  isFormSubmit?: boolean;
}): RiskClass {
  const { name, href, allowedOrigins } = args;
  if (isDestructiveName(name)) return "destructive";
  if (href) {
    if (/^(mailto|tel):/i.test(href)) return "external";
    try {
      const origin = new URL(href).origin;
      if (!allowedOrigins.includes(origin)) return "external";
    } catch {
      return "external";
    }
  }
  if (!name.trim()) return "unknown";
  return "safe";
}
