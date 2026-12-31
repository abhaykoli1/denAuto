import Link from "next/link";
import { Icon } from "@/components/Icon";

/** Newer / older links for the owner's lists. */
export function Pager({ page, hasNext, hrefFor }: { page: number; hasNext: boolean; hrefFor: (page: number) => string }) {
  if (page <= 1 && !hasNext) return null;
  return (
    <nav className="flex items-center justify-between gap-3" aria-label="Pages">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} className="btn btn-outline-light btn-sm">
          <Icon name="chevron-left" className="h-4 w-4" />
          Newer
        </Link>
      ) : (
        <span />
      )}
      <span className="text-sm text-ink-soft">Page {page}</span>
      {hasNext ? (
        <Link href={hrefFor(page + 1)} className="btn btn-outline-light btn-sm">
          Older
          <Icon name="chevron-right" className="h-4 w-4" />
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
