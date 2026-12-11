// Thin bridge around the native Telegram WebApp SDK.
// Everything here degrades gracefully when the page is opened in a normal
// browser (during local development or from a shared link).

export const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;

export const inTelegram = Boolean(tg && tg.initData);

const feedback = tg && tg.HapticFeedback ? tg.HapticFeedback : null;

function safeCall(fn) {
  try {
    fn();
  } catch (error) {
    // Telegram clients that do not support a method must never break the flow.
  }
}

export const haptics = {
  tap() { if (feedback) safeCall(() => feedback.impactOccurred("light")); },
  select() { if (feedback) safeCall(() => feedback.selectionChanged()); },
  success() { if (feedback) safeCall(() => feedback.notificationOccurred("success")); },
  warning() { if (feedback) safeCall(() => feedback.notificationOccurred("warning")); },
  error() { if (feedback) safeCall(() => feedback.notificationOccurred("error")); }
};

// Native header / chrome tuning. Called once at startup.
export function initTelegramChrome() {
  if (!tg) return false;
  safeCall(() => tg.ready());
  safeCall(() => tg.expand());
  safeCall(() => tg.setHeaderColor("secondary_bg_color"));
  safeCall(() => tg.setBackgroundColor("secondary_bg_color"));
  safeCall(() => tg.disableVerticalSwipes && tg.disableVerticalSwipes());
  document.body.classList.add("has-telegram");
  // Hide the in-page nav bar only inside a real Mini App with both native
  // controls. In a plain browser (platform "unknown", empty initData) the
  // native buttons never render, so the in-page nav must stay.
  if (tg.initData && tg.MainButton && tg.BackButton) {
    document.body.classList.add("native-nav");
  }
  return true;
}

let backHandler = null;

export function showBackButton(visible, onBack) {
  if (!tg || !tg.BackButton) return;
  if (backHandler) safeCall(() => tg.BackButton.offClick(backHandler));
  backHandler = null;
  if (visible && typeof onBack === "function") {
    backHandler = onBack;
    safeCall(() => tg.BackButton.onClick(backHandler));
    safeCall(() => tg.BackButton.show());
  } else {
    safeCall(() => tg.BackButton.hide());
  }
}

let mainHandler = null;

export function setMainButton({ text, visible = true, loading = false, onClick }) {
  if (!tg || !tg.MainButton) return;
  if (mainHandler) safeCall(() => tg.MainButton.offClick(mainHandler));
  mainHandler = null;

  if (!visible) {
    safeCall(() => tg.MainButton.hide());
    return;
  }

  safeCall(() => tg.MainButton.setText(text || ""));
  if (typeof onClick === "function") {
    mainHandler = onClick;
    safeCall(() => tg.MainButton.onClick(mainHandler));
  }
  if (loading) safeCall(() => tg.MainButton.showProgress(false));
  else safeCall(() => tg.MainButton.hideProgress());
  safeCall(() => tg.MainButton.show());
  safeCall(() => tg.MainButton.enable());
}

export function setMainButtonBusy(busy) {
  if (!tg || !tg.MainButton) return;
  if (busy) {
    safeCall(() => tg.MainButton.showProgress(false));
    safeCall(() => tg.MainButton.disable());
  } else {
    safeCall(() => tg.MainButton.hideProgress());
    safeCall(() => tg.MainButton.enable());
  }
}

export function closeMiniApp() {
  if (tg && typeof tg.close === "function") safeCall(() => tg.close());
}

export function showAlert(message, callback) {
  if (tg && typeof tg.showAlert === "function") {
    safeCall(() => tg.showAlert(message, callback));
    return;
  }
  window.alert(message);
  if (typeof callback === "function") callback();
}

// Native confirm dialog with a browser fallback; `onYes` runs only on approval.
export function confirmAction(message, onYes) {
  if (tg && typeof tg.showConfirm === "function" && tg.initData) {
    try {
      tg.showConfirm(message, ok => { if (ok) onYes(); });
      return;
    } catch (error) {
      // Older clients: fall back to the browser dialog.
    }
  }
  if (window.confirm(message)) onYes();
}
