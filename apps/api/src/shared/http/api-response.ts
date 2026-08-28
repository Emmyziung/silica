import type { ErrorCode } from "../errors/error-codes.js";

export interface ApiSuccessResponse<T> {
  data: T;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export interface ApiListResponse<T> {
  data: T[];
  meta: PaginationMeta;
}

export interface ApiErrorResponse {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
  };
}

export function successResponse<T>(data: T): ApiSuccessResponse<T> {
  return { data };
}

export function listResponse<T>(
  data: T[],
  meta: PaginationMeta,
): ApiListResponse<T> {
  return { data, meta };
}

export function errorResponse({
  code,
  message,
  requestId,
}: ApiErrorResponse["error"]): ApiErrorResponse {
  return {
    error: {
      code,
      message,
      requestId,
    },
  };
}
