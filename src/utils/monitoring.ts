import * as Sentry from '@sentry/react';

import { ROUTES } from '../constants/routes';

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 初始化 Sentry。未設定 VITE_SENTRY_DSN（例如本機開發）時不啟用。
 *
 * DSN 沿用後端 conf-ticket 專案，以 `app: frontend` tag 區分前後端事件。
 */
export const initMonitoring = () => {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn) return;

  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    initialScope: { tags: { app: 'frontend' } },
    integrations: [Sentry.browserTracingIntegration()],
    // 只對自家 API（同源 /api，經 Cloudflare Pages 轉發至後端）帶 sentry-trace / baggage，
    // 讓後端接續同一條 trace；不對 TapPay 等第三方帶 header
    tracePropagationTargets: [
      /^\/api\//,
      new RegExp(`^${escapeRegExp(window.location.origin)}/api/`),
    ],
    // 後端會沿用前端的取樣決定，付款頁需全取樣才能在 Sentry 看到完整前後端 trace
    // v11 browser SDK 不提供 samplingContext.location，且 span streaming 下 pageload / navigation
    // span 的 name 是固定的 "Pageload" / "Navigation"，因此以目前所在頁面判斷（name 為路徑時也一併參考）
    tracesSampler: ({ name }) =>
      [name, window.location.pathname].some(path =>
        path?.startsWith(ROUTES.PAYMENT)
      )
        ? 1
        : 0.1,
  });
};

export type PrimePaymentMethod = 'credit_card' | 'google_pay' | 'apple_pay';

interface GetPrimeFailure {
  method: PrimePaymentMethod;
  /** TapPay 回傳的 status / msg；Google Pay 的 err 物件格式不固定，盡量取出 */
  status?: unknown;
  msg?: unknown;
  /** 信用卡流程在 getPrime 前已建立訂單，Google / Apple Pay 則尚未建立 */
  orderId?: string | number;
  error?: unknown;
}

/**
 * 回報 TapPay getPrime 失敗。只送 status / msg / 付款方式 / orderId，不送任何卡片資料。
 */
export const reportGetPrimeFailure = ({
  method,
  status,
  msg,
  orderId,
  error,
}: GetPrimeFailure) => {
  Sentry.captureMessage('TapPay getPrime failed', {
    level: 'error',
    fingerprint: [
      'tappay-getprime-failed',
      method,
      String(status ?? 'unknown'),
    ],
    tags: {
      payment_method: method,
      tappay_status: String(status ?? 'unknown'),
      ...(orderId !== undefined && { order_id: String(orderId) }),
    },
    extra: {
      msg,
      ...(error !== undefined && {
        error: error instanceof Error ? error.message : String(error),
      }),
    },
  });
};

/** 從 TapPay 回傳的錯誤物件中取出 status / msg（格式不保證，取不到就留空） */
export const pickTapPayError = (err: unknown) => {
  if (err && typeof err === 'object') {
    const { status, msg } = err as { status?: unknown; msg?: unknown };
    return { status, msg };
  }
  return { status: undefined, msg: err };
};
