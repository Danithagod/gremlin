import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

export function NotFoundPage({ what = "page" }: { what?: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-20 text-center">
      <p className="font-serif text-6xl text-muted-foreground">404</p>
      <h1 className="text-3xl font-semibold">We couldn't find that {what}</h1>
      <p className="text-muted-foreground">It may have moved, or the link might be mistyped.</p>
      <Button asChild>
        <Link to="/">Back to the shop</Link>
      </Button>
    </div>
  );
}
