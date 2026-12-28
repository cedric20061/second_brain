// supabase/functions/send-reminders/webpush.ts
// Implémentation Web Push standard (RFC 8291 aes128gcm + RFC 8292 VAPID ES256)
// 100 % Web Crypto API native (compatible Deno Edge Runtime, Node 20+ et navigateurs, zéro dépendance npm).

export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidCredentials {
  subject: string;
  publicKey: string; // base64url (65 bytes non compressés 0x04 || X || Y)
  privateJwk: JsonWebKey;
}

export interface WebPushRequest {
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

const encoder = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(input: string): Uint8Array {
  const padded = input
    .trim()
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.trim().length / 4) * 4, '=');
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, data as BufferSource);
  return new Uint8Array(sig);
}

/** HKDF-SHA-256 (RFC 5869) jusqu'à 32 octets. */
async function hkdfSha256(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const actualSalt = salt.length > 0 ? salt : new Uint8Array(32);
  const prk = await hmacSha256(actualSalt, ikm);
  const okm = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return okm.slice(0, length);
}

/** Crée l'en-tête Authorization VAPID (RFC 8292, algorithme ES256). */
export async function createVapidAuthHeader(
  endpoint: string,
  vapid: VapidCredentials,
  cachedPrivateKey?: CryptoKey,
): Promise<string> {
  const parsed = new URL(endpoint);
  const origin = `${parsed.protocol}//${parsed.host}`;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

  const headerSegment = toBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadSegment = toBase64Url(
    encoder.encode(JSON.stringify({ aud: origin, exp, sub: vapid.subject })),
  );
  const signingInput = `${headerSegment}.${payloadSegment}`;

  const privateKey =
    cachedPrivateKey ??
    (await crypto.subtle.importKey(
      'jwk',
      vapid.privateJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    ));

  const sigBuffer = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    encoder.encode(signingInput) as BufferSource,
  );

  const jwt = `${signingInput}.${toBase64Url(new Uint8Array(sigBuffer))}`;
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

/** Chiffre un payload UTF-8 selon RFC 8291 (Content-Encoding: aes128gcm). */
export async function encryptWebPushPayload(
  plaintext: string,
  p256dhBase64: string,
  authBase64: string,
): Promise<Uint8Array> {
  const uaPublicRaw = fromBase64Url(p256dhBase64);
  const authSecret = fromBase64Url(authBase64);

  if (uaPublicRaw.length !== 65 || uaPublicRaw[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh public key');
  }
  if (authSecret.length < 16) {
    throw new Error('Invalid subscriber auth secret');
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicRaw as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );

  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKeyPair.privateKey,
      256,
    ),
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));

  // RFC 8291 §3.3 & §3.4
  const keyInfo = concatBytes(
    encoder.encode('WebPush: info\0'),
    uaPublicRaw,
    asPublicRaw,
  );
  const ikm = await hkdfSha256(authSecret, ecdhSecret, keyInfo, 32);

  const cek = await hkdfSha256(
    salt,
    ikm,
    encoder.encode('Content-Encoding: aes128gcm\0'),
    16,
  );
  const nonce = await hkdfSha256(
    salt,
    ikm,
    encoder.encode('Content-Encoding: nonce\0'),
    12,
  );

  // Dernier enregistrement RFC 8188 : texte + délimiteur 0x02
  const paddedPlaintext = concatBytes(encoder.encode(plaintext), new Uint8Array([0x02]));

  const aesKey = await crypto.subtle.importKey('raw', cek as BufferSource, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource, tagLength: 128 },
      aesKey,
      paddedPlaintext as BufferSource,
    ),
  );

  // En-tête binaire aes128gcm : salt (16) || rs (4, big-endian = 4096) || idlen (1 = 65) || asPublicRaw (65)
  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, 4096, false);
  const idLenByte = new Uint8Array([asPublicRaw.length]);

  return concatBytes(salt, rsBytes, idLenByte, asPublicRaw, ciphertext);
}

/** Construit la requête HTTP complète prête pour fetch() vers FCM / APNs / Mozilla Push. */
export async function buildWebPushRequest(
  sub: PushSubscriptionKeys,
  payload: unknown,
  vapid: VapidCredentials,
  cachedPrivateKey?: CryptoKey,
): Promise<WebPushRequest> {
  const jsonText = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const [authorization, body] = await Promise.all([
    createVapidAuthHeader(sub.endpoint, vapid, cachedPrivateKey),
    encryptWebPushPayload(jsonText, sub.p256dh, sub.auth),
  ]);

  return {
    url: sub.endpoint,
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.byteLength),
      TTL: '86400',
      // 'high' => FCM priority="high" (Android Doze) & APNs priority=10 (iOS) pour réveiller le Service Worker en arrière-plan
      Urgency: 'high',
    },
    body,
  };
}
