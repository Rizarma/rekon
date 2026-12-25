export const DEFAULT_PAGE_SIZE = 25;
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export const PAGE_SIZE_SELECT_OPTIONS = PAGE_SIZE_OPTIONS.map((size) => ({
  value: String(size),
  label: String(size),
}));

export interface PageSlice<T> {
  page: number;
  totalPages: number;
  /** Zero-based index of the first item on this page. */
  start: number;
  /** Zero-based exclusive end index. */
  end: number;
  items: T[];
}

/** Clamp the requested page and slice items for one page. */
export function paginate<T>(
  items: readonly T[],
  requestedPage: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): PageSlice<T> {
  const size = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : DEFAULT_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  const requested = Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 1;
  const page = Math.min(Math.max(1, requested), totalPages);
  const start = (page - 1) * size;
  const pageItems = items.slice(start, start + size);
  return { page, totalPages, start, end: start + pageItems.length, items: pageItems };
}

export type PaginationItem = number | 'gap';

/**
 * Compact page list: first/last always visible, current page plus one neighbour,
 * with gaps represented by a single ellipsis token.
 */
export function paginationItems(current: number, total: number): PaginationItem[] {
  const totalPages = Math.max(1, Math.floor(total));
  const page = Math.min(Math.max(1, Math.floor(current)), totalPages);
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const wanted = new Set<number>([1, totalPages, page - 1, page, page + 1]);
  if (page <= 3) {
    wanted.add(2);
    wanted.add(3);
    wanted.add(4);
  }
  if (page >= totalPages - 2) {
    wanted.add(totalPages - 1);
    wanted.add(totalPages - 2);
    wanted.add(totalPages - 3);
  }

  const sorted = [...wanted]
    .filter((value) => value >= 1 && value <= totalPages)
    .sort((a, b) => a - b);
  const result: PaginationItem[] = [];
  let previous: number | null = null;
  for (const value of sorted) {
    if (previous !== null && value - previous > 1) {
      if (value - previous === 2) result.push(previous + 1);
      else result.push('gap');
    }
    result.push(value);
    previous = value;
  }
  return result;
}
