// mobile/src/lib/qrcode.ts
// Encodeur QR Code minimaliste (ISO/IEC 18004, Mode Byte, niveau ECC L, versions 1 à 6)
// Zéro dépendance externe, 100 % local pour générer le QR code vers `/app`.

interface VersionSpec {
  version: number;
  dataCodewords: number;
  eccCodewords: number;
  alignments: number[];
}

// Toutes ces versions en ECC-L utilisent un unique bloc Reed-Solomon (pas d'entrelacement).
const VERSION_SPECS: VersionSpec[] = [
  { version: 1, dataCodewords: 19, eccCodewords: 7, alignments: [] },
  { version: 2, dataCodewords: 34, eccCodewords: 10, alignments: [6, 18] },
  { version: 3, dataCodewords: 55, eccCodewords: 15, alignments: [6, 22] },
  { version: 4, dataCodewords: 80, eccCodewords: 20, alignments: [6, 26] },
  { version: 5, dataCodewords: 108, eccCodewords: 26, alignments: [6, 30] },
];

// Tables GF(256) (polynôme primitif x^8 + x^4 + x^3 + x^2 + 1 = 0x11D)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function computeReedSolomon(data: Uint8Array, eccLen: number): Uint8Array {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < eccLen; i++) {
    const next = new Uint8Array(gen.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], root);
    }
    gen = next;
  }

  const rem = new Uint8Array(eccLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[eccLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < eccLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

export function encodeQrMatrix(text: string): boolean[][] {
  const utf8 = new TextEncoder().encode(text);
  const spec = VERSION_SPECS.find((s) => utf8.length + 2 <= s.dataCodewords);
  if (!spec) {
    throw new Error('Texte trop long pour le QR Code embarqué.');
  }

  // Construction du flux binaire : mode Byte (0100) + longueur (8 bits) + octets + terminateur
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4);
  pushBits(utf8.length, 8);
  for (const byte of utf8) pushBits(byte, 8);

  const maxBits = spec.dataCodewords * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < maxBits) {
    pushBits(padBytes[padIdx % 2], 8);
    padIdx++;
  }

  const dataBytes = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < spec.dataCodewords; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    dataBytes[i] = b;
  }

  const eccBytes = computeReedSolomon(dataBytes, spec.eccCodewords);
  const allCodewords = new Uint8Array(dataBytes.length + eccBytes.length);
  allCodewords.set(dataBytes, 0);
  allCodewords.set(eccBytes, dataBytes.length);

  const size = spec.version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunc: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark;
    isFunc[r][c] = true;
  };

  // Motifs de détection (3 coins) + séparateurs blancs
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(top + dr, left + dc, inOuter && (onBorder || inCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Lignes de synchronisation (timing patterns)
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    setFunc(6, i, dark);
    setFunc(i, 6, dark);
  }

  // Motifs d'alignement
  const coords = spec.alignments;
  for (let i = 0; i < coords.length; i++) {
    for (let j = 0; j < coords.length; j++) {
      const isCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === coords.length - 1) ||
        (i === coords.length - 1 && j === 0);
      if (isCorner) continue;
      const cr = coords[i];
      const cc = coords[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist !== 1);
        }
      }
    }
  }

  // Module sombre fixe + réservation des zones d'information de format
  setFunc(4 * spec.version + 9, 8, true);
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (!isFunc[i][8]) setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    if (i < 7) setFunc(size - 1 - i, 8, false);
  }

  // Placement en zigzag des bits de données + ECC
  let bitCursor = 0;
  const totalBits = allCodewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = right - dc;
        if (!isFunc[r][c]) {
          let dark = false;
          if (bitCursor < totalBits) {
            dark = ((allCodewords[bitCursor >>> 3] >>> (7 - (bitCursor & 7))) & 1) === 1;
            bitCursor++;
          }
          // Masque 0 : (r + c) % 2 === 0
          if ((r + c) % 2 === 0) dark = !dark;
          modules[r][c] = dark;
        }
      }
    }
    upward = !upward;
  }

  // Écriture des 15 bits de format pour ECC-L (01) + Masque 0 (000) => 0x77C4
  const fmt = 0x77c4;
  const getFmtBit = (idx: number) => ((fmt >>> idx) & 1) === 1;

  for (let i = 0; i <= 5; i++) modules[8][i] = getFmtBit(14 - i);
  modules[8][7] = getFmtBit(8);
  modules[8][8] = getFmtBit(7);
  modules[7][8] = getFmtBit(6);
  for (let i = 0; i < 6; i++) modules[5 - i][8] = getFmtBit(5 - i);

  for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = getFmtBit(i);
  for (let i = 0; i < 7; i++) modules[size - 7 + i][8] = getFmtBit(14 - i);

  return modules;
}
