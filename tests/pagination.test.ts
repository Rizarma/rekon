import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZE_OPTIONS,
  PAGE_SIZE_SELECT_OPTIONS,
  paginate,
  paginationItems,
} from '../src/ui/pagination';

describe('pagination helper', () => {
  it('defaults to 25 rows per page with 10/25/50/100 options', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(25);
    expect(PAGE_SIZE_OPTIONS).toEqual([10, 25, 50, 100]);
    expect(PAGE_SIZE_SELECT_OPTIONS.map((option) => option.value)).toEqual([
      '10',
      '25',
      '50',
      '100',
    ]);
  });

  it('slices pages and clamps out-of-range page requests', () => {
    const items = Array.from({ length: 30 }, (_, index) => index + 1);
    const first = paginate(items, 1, DEFAULT_PAGE_SIZE);
    expect(first).toMatchObject({ page: 1, totalPages: 2, start: 0, end: 25 });
    expect(first.items).toHaveLength(25);
    expect(first.items[0]).toBe(1);
    expect(first.items[24]).toBe(25);

    const second = paginate(items, 2, DEFAULT_PAGE_SIZE);
    expect(second).toMatchObject({ page: 2, totalPages: 2, start: 25, end: 30 });
    expect(second.items).toEqual([26, 27, 28, 29, 30]);

    expect(paginate(items, 99, 25).page).toBe(2);
    expect(paginate(items, -4, 25).page).toBe(1);
    expect(paginate([], 1, 25)).toMatchObject({ page: 1, totalPages: 1, start: 0, end: 0 });
    expect(paginate(items, 1, 0).totalPages).toBe(2);
  });

  it('builds compact page numbers with single-gaps expanded and longer gaps elided', () => {
    expect(paginationItems(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(paginationItems(1, 20)).toEqual([1, 2, 3, 4, 'gap', 20]);
    expect(paginationItems(4, 20)).toEqual([1, 2, 3, 4, 5, 'gap', 20]);
    expect(paginationItems(5, 20)).toEqual([1, 'gap', 4, 5, 6, 'gap', 20]);
    expect(paginationItems(20, 20)).toEqual([1, 'gap', 17, 18, 19, 20]);
    expect(paginationItems(99, 20)).toEqual([1, 'gap', 17, 18, 19, 20]);
    expect(paginationItems(1, 1)).toEqual([1]);
  });
});
