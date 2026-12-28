/**
 * 付款監控回報的純函式（不依賴 Sentry / import.meta.env），方便單元測試。
 * 實際送出在 monitoring.ts。
 */

export type PrimePaymentMethod = 'credit_card' | 'google_pay' | 'apple_pay';

export type ReportLevel = 'info' | 'error';

export interface MessageReport {
  level: ReportLevel;
  fingerprint: string[];
  tags: Record<string, string>;
  extra: Record<string, unknown>;
}

/**
 * 把 TapPay 回傳的 originalError（常是瀏覽器 Event / DOMException）描述成短字串，
 * 例如 `Event:cancel`、`DOMException:AbortError`、`TypeError`。
 * 不送完整物件，避免序列化出 `[Event]` 這種沒有資訊的內容。
 */
export const describeOriginalError = (error: unknown): string | undefined => {
  if (error === undefined || error === null) return undefined;
  if (typeof error === 'string') return 'string';
  if (typeof error !== 'object') return typeof error;

  const { name, type } = error as { name?: unknown; type?: unknown };
  const ctor = (error as { constructor?: { name?: unknown } }).constructor
    ?.name;
  const base = typeof ctor === 'string' && ctor ? ctor : 'Object';

  if (typeof name === 'string' && name) {
    return base === name ? name : `${base}:${name}`;
  }
  if (typeof type === 'string' && type) return `${base}:${type}`;
  return base;
};

/**
 * 使用者主動取消付款視窗（例如關閉 Apple Pay 面板）不是系統錯誤。
 * TapPay 的 `[Apple Pay] Unexcept Error`（401）會把 session 的 oncancel Event 放在 originalError，
 * 因此以 originalError 是 `cancel` 事件判斷。
 */
export const isUserCancelled = (originalError: unknown): boolean => {
  const description = describeOriginalError(originalError);
  return description?.toLowerCase().endsWith(':cancel') ?? false;
};

export interface GetPrimeFailureInput {
  method: PrimePaymentMethod;
  status?: unknown;
  msg?: unknown;
  orderId?: string | number;
  /** 非 TapPay 回傳而是 try/catch 抓到的例外 */
  error?: unknown;
  /** TapPay 回傳物件中的 originalError */
  originalError?: unknown;
}

export const buildGetPrimeReport = ({
  method,
  status,
  msg,
  orderId,
  error,
  originalError,
}: GetPrimeFailureInput): MessageReport => {
  const cancelled = isUserCancelled(originalError);
  const statusTag = String(status ?? 'unknown');
  const originalErrorType = describeOriginalError(originalError);

  return {
    level: cancelled ? 'info' : 'error',
    // 取消與真正失敗分開成不同 issue，才不會把取消算進錯誤量
    fingerprint: [
      cancelled ? 'tappay-getprime-cancelled' : 'tappay-getprime-failed',
      method,
      statusTag,
    ],
    tags: {
      payment_method: method,
      tappay_status: statusTag,
      user_cancelled: String(cancelled),
      ...(originalErrorType && { original_error_type: originalErrorType }),
      ...(orderId !== undefined && { order_id: String(orderId) }),
    },
    extra: {
      msg,
      ...(error !== undefined && {
        error: error instanceof Error ? error.message : String(error),
      }),
    },
  };
};

/**
 * 付款 API（POST /v1/payments/create）的結果分類：
 * - rejected：後端明確回錯誤，未扣款
 * - possibly_charged：可能已扣款（不可讓使用者重試）
 * - uncertain：逾時或網路中斷，結果不明
 * - unknown_response：2xx 但回應無法判斷
 */
export type PaymentApiOutcome =
  | 'rejected'
  | 'possibly_charged'
  | 'uncertain'
  | 'unknown_response';

export interface PaymentApiFailureInput {
  method: PrimePaymentMethod;
  orderId: string;
  outcome: PaymentApiOutcome;
  error?: unknown;
}

export const buildPaymentApiReport = ({
  method,
  orderId,
  outcome,
  error,
}: PaymentApiFailureInput): MessageReport => {
  const { status, response } = (error ?? {}) as {
    status?: unknown;
    response?: { code?: unknown };
  };
  const httpStatus = typeof status === 'number' ? String(status) : undefined;
  const errorCode =
    typeof response?.code === 'string' ? response.code : undefined;

  return {
    // 可能已扣款／結果不明需要人工對帳，其餘為明確失敗
    level: 'error',
    fingerprint: ['payment-api-failed', method, outcome, errorCode ?? 'none'],
    tags: {
      payment_method: method,
      order_id: orderId,
      payment_outcome: outcome,
      ...(httpStatus && { http_status: httpStatus }),
      ...(errorCode && { error_code: errorCode }),
    },
    extra: {
      ...(error !== undefined && {
        error: error instanceof Error ? error.message : String(error),
      }),
    },
  };
};

export type ApplePayAvailability = 'unsupported' | 'no_active_card' | 'ready';

/** 依 TPDirect.paymentRequestApi.setupPaymentRequest 的回傳判斷 Apple Pay 是否可用 */
export const resolveApplePayAvailability = (
  result:
    | {
        browserSupportPaymentRequest?: boolean;
        canMakePaymentWithActiveCard?: boolean;
      }
    | null
    | undefined
): ApplePayAvailability => {
  if (!result?.browserSupportPaymentRequest) return 'unsupported';
  if (!result.canMakePaymentWithActiveCard) return 'no_active_card';
  return 'ready';
};
