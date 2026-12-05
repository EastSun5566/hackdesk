import type { UseQueryResult } from '@tanstack/react-query';

/**
 * Keeps what the workbench reads from each document query. As a module-level `combine` for
 * useQueries, it keeps the array's identity until one of these values changes, so the maps built
 * from it no longer change on every render. Reading only these fields also keeps a change to any
 * other field from rendering again.
 */
export function pickDocumentQueryStates<TData, TError>(results: UseQueryResult<TData, TError>[]) {
  return results.map(({ data, error, status, isFetching, isLoading, refetch }) => ({ data, error, status, isFetching, isLoading, refetch }));
}
