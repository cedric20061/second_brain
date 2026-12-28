// mobile/src/lib/push.ts
// Enregistrement du Service Worker et gestion de l'abonnement Web Push (Android & iOS 16.4+).

import {
  deletePushSubscriptionOnCloud,
  fetchVapidPublicKey,
  registerPushSubscriptionOnCloud,
} from './api';

export interface DevicePushState {
  supported: boolean;
  isIos: boolean;
  isStandalone: boolean;
  needsIosInstall: boolean;
  subscribed: boolean;
  permission: NotificationPermission | 'unsupported';
}

export function isIosDevice(): boolean {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMedia =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const androidWebApk = document.referrer.startsWith('android-app://');
  return standaloneMedia || iosStandalone || androidWebApk;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
    reg.update().catch(() => {});
    return reg;
  } catch (err) {
    console.warn('[Remember PWA] Échec enregistrement Service Worker :', err);
    return null;
  }
}

export async function inspectDevicePushState(): Promise<DevicePushState> {
  const isIos = isIosDevice();
  const isStandalone = isStandalonePwa();
  const supported =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  if (!supported) {
    return {
      supported: false,
      isIos,
      isStandalone,
      needsIosInstall: isIos && !isStandalone,
      subscribed: false,
      permission: 'unsupported',
    };
  }

  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();

  return {
    supported: true,
    isIos,
    isStandalone,
    needsIosInstall: isIos && !isStandalone,
    subscribed: Boolean(sub),
    permission: Notification.permission,
  };
}

export async function enablePushOnThisDevice(): Promise<DevicePushState> {
  const isIos = isIosDevice();
  const isStandalone = isStandalonePwa();
  if (isIos && !isStandalone) {
    throw new Error(
      'Sur iPhone/iPad, ajoute d’abord l’app sur l’écran d’accueil (Partager → Sur l’écran d’accueil) puis rouvre-la.',
    );
  }

  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Ce navigateur ne supporte pas les notifications Web Push.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Permission de notification refusée dans les réglages du navigateur.');
  }

  const vapidPublicKey = await fetchVapidPublicKey();
  const reg = await navigator.serviceWorker.ready;

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
    });
  }

  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!p256dh || !auth) {
    throw new Error('Clés de chiffrement Web Push introuvables sur cet appareil.');
  }

  await registerPushSubscriptionOnCloud({
    endpoint: sub.endpoint,
    p256dh,
    auth,
    deviceLabel: detectDeviceLabel(),
  });

  return inspectDevicePushState();
}

export async function disablePushOnThisDevice(): Promise<DevicePushState> {
  if ('serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await deletePushSubscriptionOnCloud(sub.endpoint).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
  }
  return inspectDevicePushState();
}

function urlBase64ToUint8Array(base64UrlString: string): Uint8Array {
  const padded = base64UrlString
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(base64UrlString.length / 4) * 4, '=');
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function detectDeviceLabel(): string {
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  return 'Navigateur';
}
