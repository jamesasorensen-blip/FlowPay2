'use strict';
const relay = 'https://flowpay-private-banking-staging.onrender.com/notification-test/';
const enable = document.getElementById('enable');
const tests = document.getElementById('tests');
const status = document.getElementById('status');
const buttons = document.querySelectorAll('button');
const scope = new URL('./', location.href).href;
document.getElementById('environment').textContent =
  location.hostname === 'flowpay-private-banking-staging.onrender.com' ? 'Private Banking Staging' : 'Full Guest Staging';
let registration, serverKey, subscription;

function busy(value) { for (const button of buttons) button.disabled = value; }
function message(text) { status.textContent = text; }

async function start() {
  const opened = new URL(location.href).searchParams.get('opened');
  const labels = {test: 'Delivery test', deposit: 'Sample paycheck', bill: 'Sample electric bill', purchase: 'Sample debit purchase'};
  if (Object.hasOwn(labels, opened)) {
    document.getElementById('opened').hidden = false;
    document.getElementById('example').textContent = labels[opened];
  }
  if (!('Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window)) {
    message('Open this HTTPS page in Chrome on Android to test push.');
    return;
  }
const response = await fetch(new URL('key', relay), {cache: 'no-store', credentials: 'omit'});
  if (!response.ok) throw Error();
  serverKey = (await response.json()).key;
  registration = await navigator.serviceWorker.register('./worker.js', {scope});
  if (!registration.active) {
    const worker = registration.installing ?? registration.waiting;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(reject, 10000);
      const check = () => {
        if (worker?.state === 'activated') { clearTimeout(timeout); resolve(); }
        if (worker?.state === 'redundant') { clearTimeout(timeout); reject(); }
      };
      worker?.addEventListener('statechange', check);
      check();
    });
  }
  subscription = await registration.pushManager.getSubscription();
  tests.hidden = !subscription;
  busy(false);
  message(subscription ? 'Choose a fictional alert below.' : 'Enable notifications to start the test.');
}

enable.onclick = async () => {
  busy(true);
  try {
    if (await Notification.requestPermission() !== 'granted') {
      message('Allow notifications for this site in Chrome’s site settings and try again.');
      return;
    }
    if (subscription) await subscription.unsubscribe();
    subscription = await registration.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: serverKey});
    tests.hidden = false;
    message('Notifications enabled. Choose a test.');
  } catch {
    message('Chrome could not enable test notifications. Reload the page and try again.');
  } finally { busy(false); }
};

for (const button of tests.querySelectorAll('[data-alert]')) {
  button.onclick = async () => {
    busy(true);
    message('Sending in 8 seconds. Lock your phone now.');
    try {
      const response = await fetch(new URL('send', relay), {
        method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({kind: button.dataset.alert, subscription})
      });
      if (response.status === 429) message('Wait 30 seconds between tests.');
      else if (!response.ok) message('Delivery failed. Enable notifications again and retry.');
      else message('The push provider accepted the alert. Check your phone for delivery.');
    } catch { message('The test service could not be reached. Try again.'); }
    finally { busy(false); }
  };
}

document.getElementById('disable').onclick = async () => {
  busy(true);
  try {
    await subscription.unsubscribe();
    subscription = null;
    tests.hidden = true;
    message('Test notifications disabled.');
  } catch { message('Chrome could not disable notifications. Use site settings to remove permission.'); }
  finally { busy(false); }
};

start().catch(() => message('The notification test service is unavailable. Reload in a moment.'));
