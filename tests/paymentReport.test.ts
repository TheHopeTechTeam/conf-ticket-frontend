import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  buildGetPrimeReport,
  buildPaymentApiReport,
  describeOriginalError,
  isUserCancelled,
  resolveApplePayAvailability,
} from '../src/utils/paymentReport.ts';

// Node 沒有 DOM Event，用同名 class 模擬瀏覽器丟出的事件物件
class Event {
  type: string;
  constructor(type: string) {
    this.type = type;
  }
}
class DOMException extends Error {
  constructor(message: string, name: string) {
    super(message);
    this.name = name;
  }
}

test('describeOriginalError: 取出建構子與事件類型，而不是 [Event]', () => {
  assert.equal(describeOriginalError(new Event('cancel')), 'Event:cancel');
  assert.equal(
    describeOriginalError(new DOMException('x', 'AbortError')),
    'DOMException:AbortError'
  );
  assert.equal(describeOriginalError(new TypeError('x')), 'TypeError');
  assert.equal(describeOriginalError({}), 'Object');
  assert.equal(describeOriginalError('boom'), 'string');
  assert.equal(describeOriginalError(undefined), undefined);
  assert.equal(describeOriginalError(null), undefined);
});

test('isUserCancelled: 只有 cancel 事件算使用者取消', () => {
  assert.equal(isUserCancelled(new Event('cancel')), true);
  assert.equal(isUserCancelled(new Event('CANCEL')), true);
  assert.equal(isUserCancelled(new Event('error')), false);
  assert.equal(isUserCancelled(new DOMException('x', 'AbortError')), false);
  assert.equal(isUserCancelled(undefined), false);
});

test('buildGetPrimeReport: 使用者取消以 info 回報且獨立 fingerprint', () => {
  const report = buildGetPrimeReport({
    method: 'apple_pay',
    status: 401,
    msg: '[Apple Pay] Unexcept Error',
    originalError: new Event('cancel'),
  });

  assert.equal(report.level, 'info');
  assert.deepEqual(report.fingerprint, [
    'tappay-getprime-cancelled',
    'apple_pay',
    '401',
  ]);
  assert.equal(report.tags.user_cancelled, 'true');
  assert.equal(report.tags.original_error_type, 'Event:cancel');
  assert.equal(report.tags.tappay_status, '401');
});

test('buildGetPrimeReport: 其他失敗維持 error，並帶上 originalError 類型', () => {
  const report = buildGetPrimeReport({
    method: 'apple_pay',
    status: 401,
    msg: '[Apple Pay] Unexcept Error',
    originalError: new Event('error'),
  });

  assert.equal(report.level, 'error');
  assert.deepEqual(report.fingerprint, [
    'tappay-getprime-failed',
    'apple_pay',
    '401',
  ]);
  assert.equal(report.tags.user_cancelled, 'false');
  assert.equal(report.tags.original_error_type, 'Event:error');
});

test('buildGetPrimeReport: 沒有 originalError 或 status 時不帶多餘 tag', () => {
  const report = buildGetPrimeReport({ method: 'credit_card', orderId: 42 });

  assert.equal(report.level, 'error');
  assert.equal(report.tags.tappay_status, 'unknown');
  assert.equal(report.tags.order_id, '42');
  assert.equal('original_error_type' in report.tags, false);
});

test('buildGetPrimeReport: try/catch 例外只送 message', () => {
  const report = buildGetPrimeReport({
    method: 'google_pay',
    error: new Error('sdk crashed'),
  });

  assert.equal(report.extra.error, 'sdk crashed');
});

test('buildPaymentApiReport: HTTP 錯誤帶上 status 與後端錯誤碼', () => {
  const report = buildPaymentApiReport({
    method: 'credit_card',
    orderId: 'order-1',
    outcome: 'possibly_charged',
    error: {
      status: 500,
      response: { code: 'PAYMENT_OUTCOME_UNKNOWN', message: '不應被送出' },
    },
  });

  assert.equal(report.level, 'error');
  assert.deepEqual(report.tags, {
    payment_method: 'credit_card',
    order_id: 'order-1',
    payment_outcome: 'possibly_charged',
    http_status: '500',
    error_code: 'PAYMENT_OUTCOME_UNKNOWN',
  });
  assert.deepEqual(report.fingerprint, [
    'payment-api-failed',
    'credit_card',
    'possibly_charged',
    'PAYMENT_OUTCOME_UNKNOWN',
  ]);
  // 後端訊息文字不進 tag / extra
  assert.equal(JSON.stringify(report).includes('不應被送出'), false);
});

test('buildPaymentApiReport: 逾時或網路錯誤沒有 status / code', () => {
  const report = buildPaymentApiReport({
    method: 'apple_pay',
    orderId: 'order-2',
    outcome: 'uncertain',
    error: new Error('timeout'),
  });

  assert.equal(report.tags.payment_outcome, 'uncertain');
  assert.equal('http_status' in report.tags, false);
  assert.equal('error_code' in report.tags, false);
  assert.equal(report.fingerprint[3], 'none');
  assert.equal(report.extra.error, 'timeout');
});

test('buildPaymentApiReport: 2xx 但回應無法判斷（沒有 error）', () => {
  const report = buildPaymentApiReport({
    method: 'google_pay',
    orderId: 'order-3',
    outcome: 'unknown_response',
  });

  assert.equal(report.tags.payment_outcome, 'unknown_response');
  assert.deepEqual(report.extra, {});
});

test('resolveApplePayAvailability: 區分不支援、沒綁卡、可用', () => {
  assert.equal(
    resolveApplePayAvailability({
      browserSupportPaymentRequest: false,
      canMakePaymentWithActiveCard: false,
    }),
    'unsupported'
  );
  assert.equal(
    resolveApplePayAvailability({
      browserSupportPaymentRequest: true,
      canMakePaymentWithActiveCard: false,
    }),
    'no_active_card'
  );
  assert.equal(
    resolveApplePayAvailability({
      browserSupportPaymentRequest: true,
      canMakePaymentWithActiveCard: true,
    }),
    'ready'
  );
  assert.equal(resolveApplePayAvailability(undefined), 'unsupported');
  assert.equal(resolveApplePayAvailability(null), 'unsupported');
});
