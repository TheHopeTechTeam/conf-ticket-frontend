import { useCallback } from 'react';
import { SUPPORTED_NETWORKS } from '../constants/payment';
import { ROUTES } from '../constants/routes';
import { useLoading } from '../contexts/LoadingContext';
import { PaymentData, PaymentReadyState } from '../types/payment';
import {
  pickTapPayError,
  reportApplePayUnavailable,
  reportGetPrimeFailure,
} from '../utils/monitoring';
import {
  isUserCancelled,
  resolveApplePayAvailability,
} from '../utils/paymentReport';
import { usePaymentResult } from './usePaymentResult';

declare global {
  interface Window {
    TPDirect: any;
  }
}

export const usePaymentMethods = (
  paymentData: PaymentData,
  updatePaymentReady: (updates: Partial<PaymentReadyState>) => void,
  paymentResult: ReturnType<typeof usePaymentResult>,
  user: any,
  navigate: (route: string) => void,
  setWarnMessage: (message: string) => void,
  setIsWarnDialogOpen: (isOpen: boolean) => void,
  setErrorDetails?: (details: string) => void
) => {
  const { showLoading, hideLoading } = useLoading();
  const { finishWithError, createOrder, pay } = paymentResult;

  const checkGooglePayAvailability = useCallback(() => {
    if (!paymentData) return;

    const paymentRequest = {
      allowedNetworks: SUPPORTED_NETWORKS.COMMON,
      price: paymentData.summary.totalAmount.toString(),
      currency: 'TWD',
    };

    window.TPDirect.googlePay.setupPaymentRequest(
      paymentRequest,
      function (err: any, result: any) {
        if (err) {
          console.error('Google Pay setup error:', err);
          updatePaymentReady({ isGooglePayReady: false });
          return;
        }

        if (result.canUseGooglePay) {
          updatePaymentReady({ isGooglePayReady: true });
        } else {
          updatePaymentReady({ isGooglePayReady: false });
          setWarnMessage('此裝置不支援 Google Pay');
          setIsWarnDialogOpen(true);
        }
      }
    );
  }, [paymentData, updatePaymentReady, setWarnMessage, setIsWarnDialogOpen]);

  const setupGooglePay = useCallback(async () => {
    if (!paymentData || !user) {
      finishWithError('付款資料遺失，請重新選購票券');
      return;
    }

    // 檢查用戶是否有完整資料
    if (!user?.name) {
      navigate(ROUTES.PROFILE);
      return;
    }

    try {
      showLoading('啟動 Google Pay...');

      // 直接啟動 Google Pay（必須在用戶手勢中同步執行）
      window.TPDirect.googlePay.getPrime(async function (err: any, prime: any) {
        if (err) {
          console.error('Google Pay getPrime error:', err);
          reportGetPrimeFailure({
            method: 'google_pay',
            ...pickTapPayError(err),
          });
          finishWithError('Google Pay 付款失敗，請重試或選擇其他付款方式');
          return;
        }

        // Google Pay 成功後才建立訂單
        const orderId = await createOrder(paymentData, user.id);
        if (!orderId) return;

        await pay(
          orderId,
          prime,
          { name: user.name, email: user.email, tel: user.tel },
          'google_pay'
        );
      });
    } catch (error: any) {
      console.error('啟動 Google Pay 失敗', error);
      reportGetPrimeFailure({ method: 'google_pay', error });
      finishWithError('Google Pay 付款失敗，請重試或選擇其他付款方式');
    }
  }, [
    paymentData,
    user,
    navigate,
    showLoading,
    finishWithError,
    createOrder,
    pay,
  ]);

  const checkApplePayAvailability = useCallback(async () => {
    if (!paymentData) return;

    // 首先檢查瀏覽器和設備支援度
    const isAvailable = window.TPDirect.paymentRequestApi.checkAvailability();

    if (!isAvailable) {
      updatePaymentReady({ isApplePayReady: false });
      return;
    }

    // 設定 Apple Pay 基本配置
    window.TPDirect.paymentRequestApi.setupApplePay({
      merchantIdentifier: import.meta.env.VITE_APPLE_MERCHANT_ID || '',
      countryCode: 'TW',
    });

    // 設定付款請求但不立即觸發
    const paymentRequest = {
      supportedNetworks: SUPPORTED_NETWORKS.COMMON,
      supportedMethods: ['apple_pay'],
      displayItems: [
        {
          label: 'TapPay',
          amount: {
            currency: 'TWD',
            value: paymentData.summary.totalAmount.toString(),
          },
        },
      ],
      total: {
        label: 'The Hope 線上付款',
        amount: {
          currency: 'TWD',
          value: paymentData.summary.totalAmount.toString(),
        },
      },
    };

    // 驗證付款能力
    const result: {
      browserSupportPaymentRequest: boolean;
      canMakePaymentWithActiveCard: boolean;
    } = await new Promise(resolve => {
      window.TPDirect.paymentRequestApi.setupPaymentRequest(
        paymentRequest,
        resolve
      );
    });

    const availability = resolveApplePayAvailability(result);

    if (availability === 'unsupported') {
      updatePaymentReady({ isApplePayReady: false });
      setWarnMessage('此裝置不支援 Apple Pay');
      setIsWarnDialogOpen(true);
      return;
    }

    // 沒有可用卡片時 getPrime 會失敗（401）。只提示、不停用按鈕，
    // 避免 canMakePayment 在部分瀏覽器誤判時把真的有卡的使用者擋掉
    if (availability === 'no_active_card') {
      reportApplePayUnavailable('no_active_card');
      setWarnMessage(
        '尚未偵測到 Apple 錢包中的可用卡片，請先新增卡片，或改用其他付款方式'
      );
      setIsWarnDialogOpen(true);
    }

    updatePaymentReady({ isApplePayReady: true });
  }, [paymentData, updatePaymentReady, setWarnMessage, setIsWarnDialogOpen]);

  const setupApplePay = useCallback(async () => {
    if (!paymentData || !user) {
      finishWithError('付款資料遺失，請重新選購票券');
      return;
    }

    // 檢查用戶是否有完整資料
    if (!user?.name) {
      navigate(ROUTES.PROFILE);
      return;
    }

    try {
      showLoading('啟動 Apple Pay...');
      // 直接啟動 Apple Pay（必須在用戶手勢中同步執行）
      window.TPDirect.paymentRequestApi.getPrime(async (result: any) => {
        if (result.status !== 0) {
          // 更詳細的錯誤資訊
          console.error('Apple Pay getPrime error:', result);
          console.error('Error status:', result.status);
          console.error('Error message:', result.msg);
          reportGetPrimeFailure({
            method: 'apple_pay',
            status: result.status,
            msg: result.msg,
            originalError: result.originalError,
          });

          // 使用者自己關閉 Apple Pay 面板：不是失敗，不顯示錯誤，回到付款表單
          if (isUserCancelled(result.originalError)) {
            hideLoading();
            return;
          }

          // 設定詳細錯誤資訊
          const errorDetails = `Apple Pay Error:\nStatus: ${result.status}\nMessage: ${result.msg}\nMerchant ID: ${import.meta.env.VITE_APPLE_MERCHANT_ID}`;
          if (setErrorDetails) {
            setErrorDetails(errorDetails);
          }

          // 根據不同錯誤給出不同提示
          finishWithError(
            result.status === 403
              ? 'Apple Pay 服務暫時無法使用，請嘗試其他付款方式'
              : 'Apple Pay 付款失敗，請重試或選擇其他付款方式'
          );
          return;
        }

        // Apple Pay 成功後才建立訂單
        const orderId = await createOrder(paymentData, user.id);
        if (!orderId) return;

        // 依回應判斷同步成功或 3DS 導轉（202 不可直接顯示成功）
        await pay(
          orderId,
          result.prime,
          { name: user.name, email: user.email, tel: user.tel },
          'apple_pay'
        );
      });
    } catch (error: any) {
      console.error('啟動 Apple Pay 失敗', error);
      reportGetPrimeFailure({ method: 'apple_pay', error });
      finishWithError('Apple Pay 付款失敗，請重試或選擇其他付款方式');
    }
  }, [
    paymentData,
    user,
    navigate,
    showLoading,
    hideLoading,
    finishWithError,
    createOrder,
    pay,
    setErrorDetails,
  ]);

  return {
    setupGooglePay,
    setupApplePay,
    checkApplePayAvailability,
    checkGooglePayAvailability,
  };
};
