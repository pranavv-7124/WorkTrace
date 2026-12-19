/** Standard success envelope: { data, meta? }. Errors use ProblemDetailsFilter instead. */
export interface PageMeta { page: number; size: number; total: number }
export interface ApiResponse<T> { data: T; meta?: PageMeta }

export const ok = <T>(data: T, meta?: PageMeta): ApiResponse<T> => (meta ? { data, meta } : { data });
