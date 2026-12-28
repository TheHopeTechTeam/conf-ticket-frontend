import * as Sentry from '@sentry/react';

import { ROUTES } from '../constants/routes';
import {
  buildGetPrimeReport,
  buildPaymentApiReport,
  type GetPrimeFailureInput,
  type MessageReport,
  type PaymentApiFailureInput,
} from './paymentReport';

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

export type { PrimePaymentMethod } from './paymentReport';

const captureReport = (message: string, report: MessageReport) =>
  Sentry.captureMessage(message, {
    level: report.level,
    fingerprint: report.fingerprint,
    tags: report.tags,
    extra: report.extra,
  });

/**
 * 回報 TapPay getPrime 失敗。只送 status / msg / 付款方式 / orderId，不送任何卡片資料。
 * 使用者主動取消付款視窗以 info 回報，不計入錯誤。
 */
export const reportGetPrimeFailure = (failure: GetPrimeFailureInput) =>
  captureReport('TapPay getPrime failed', buildGetPrimeReport(failure));

/** 回報付款 API（payments/create）失敗或結果不明。只送訂單 ID、HTTP status 與錯誤碼。 */
export const reportPaymentApiFailure = (failure: PaymentApiFailureInput) =>
  captureReport('Payment API failed', buildPaymentApiReport(failure));

/** 回報 Apple Pay 不可用（例如 Apple 錢包沒有可用卡片）。 */
export const reportApplePayUnavailable = (reason: 'no_active_card') =>
  Sentry.captureMessage('Apple Pay unavailable', {
    level: 'info',
    fingerprint: ['apple-pay-unavailable', reason],
    tags: { payment_method: 'apple_pay', apple_pay_unavailable: reason },
  });

/** 從 TapPay 回傳的錯誤物件中取出 status / msg / originalError（格式不保證，取不到就留空） */
export const pickTapPayError = (err: unknown) => {
  if (err && typeof err === 'object') {
    const { status, msg, originalError } = err as {
      status?: unknown;
      msg?: unknown;
      originalError?: unknown;
    };
    return { status, msg, originalError };
  }
  return { status: undefined, msg: err, originalError: undefined };
};
