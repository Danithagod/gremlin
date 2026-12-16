import * as React from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** − / input / + control. Typed values are committed on blur or Enter. */
export function QuantityStepper({
  value,
  min = 1,
  max,
  label,
  onChange,
  onInvalid,
  disabled,
  className,
}: {
  value: number;
  min?: number;
  max: number;
  label: string;
  onChange: (next: number) => void;
  onInvalid?: (message: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = React.useState(String(value));
  React.useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const trimmed = draft.trim();
    const n = Number(trimmed);
    if (!/^\d+$/.test(trimmed) || n < min) {
      onInvalid?.(`Quantity must be a whole number of at least ${min}.`);
      setDraft(String(value));
      return;
    }
    if (n > max) {
      onInvalid?.(`Only ${max} available.`);
      setDraft(String(value));
      if (value !== max) onChange(max);
      return;
    }
    if (n !== value) onChange(n);
  };

  return (
    <div className={cn("inline-flex items-center rounded-md border border-input bg-card shadow-xs", className)}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`Decrease ${label}`}
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus />
      </Button>
      <input
        aria-label={label}
        inputMode="numeric"
        className="tabular h-8 w-11 border-x border-input bg-transparent text-center text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`Increase ${label}`}
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus />
      </Button>
    </div>
  );
}
