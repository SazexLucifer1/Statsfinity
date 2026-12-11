import QRCode from 'qrcode';
import { bildAusDataUrl, kartenBildAlsDataUrl } from './card-image-datauri';
import { manaSchriftLaden, manaSymbol } from './steckbrief-canvas';

/**
 * Zeichnet den Flyer zum Jahresabschluss-Draft (Spenden-Aushang) als A4-Seite.
 *
 * Oben ein Fächer aus echten Kartenbildern (Commander der Gruppe, bewusst ohne Beschriftung - der
 * Flyer hängt vor dem Jahresquiz aus und soll nichts verraten), in der Mitte drei Witz-Karten
 * (Spende, Sponsor, Pizza) im heutigen Kartenrahmen mit echten Manasymbolen, Typzeile, Regeltext,
 * Flavor und dem Betrag im Kasten, in dem sonst Stärke/Widerstand steht.
 *
 * Wie beim Steckbrief IST das Canvas die Ansicht: Der Dialog zeigt genau dieses Bild, und das PDF
 * enthält dieselben Pixel. Alle Texte kommen fertig übersetzt herein (FlyerTexte), diese Datei
 * kennt keine Sprache. Manasymbole zeichnet manaSymbol() aus steckbrief-canvas.ts - dieselbe
 * Schrift wie überall in der App.
 */

/** Logische Seitengröße (A4 bei 150 dpi). Gezeichnet wird mit FLYER_SCALE für den Druck. */
export const FLYER_W = 1240;
export const FLYER_H = 1754;
export const FLYER_SCALE = 2;

export const SERIF =
  "'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, 'Times New Roman', serif";
export const SANS =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, sans-serif";

export const INK = '#2b1d12';
export const INK_SOFT = '#5a4532';
export const GOLD = '#b0802f';
export const GOLD_LIGHT = '#e2bf6e';
const PARCHMENT = '#f1e4c6';
export const CARD_BLACK = '#110d0a';

/** Rahmenfarben nach dem alten Kartenrahmen (Alpha bis Mirage): hell, dunkel. */
const FRAME: Record<string, [string, string]> = {
  W: ['#efe7cf', '#cfc3a1'],
  U: ['#3d76b5', '#24507f'],
  B: ['#4a413b', '#231e1a'],
  R: ['#cc4e33', '#8d2c1b'],
  G: ['#3a8a52', '#205a33'],
  M: ['#d6b45c', '#9c7a2c'],
  C: ['#b2aaa0', '#7d756b'],
};

/** Eine Karte im Fächer oben: nur Name (als Schlüssel), Kartenbild und Farben für den Ersatz. */
export interface FlyerCommander {
  name: string;
  imageUrl: string | null;
  colors: string[];
}

/** Texte einer Witz-Karte. Farbe, Kosten und Bild legt die Reihenfolge fest (WITZ_KARTEN). */
export interface FlyerWitzKarte {
  name: string;
  typ: string;
  regel: string;
  flavor: string;
  /** Betrag im Stärke/Widerstand-Kasten, z.B. "35 €". */
  wert: string;
}

export interface FlyerTexte {
  kicker: string;
  headline: string;
  subtitle: string;
  free: string;
  freeText: string;
  /** Genau drei: Spende, Sponsor, Pizza. */
  witzKarten: FlyerWitzKarte[];
  qrPlaceholder: string;
  howTitle: string;
  steps: { title: string; text: string }[];
  thanks: string;
  footer: string;
}

export interface FlyerDaten {
  texte: FlyerTexte;
  /** Höchstens fünf; fehlende Plätze werden mit leeren Karten in W/U/B/R/G aufgefüllt. */
  commanders: FlyerCommander[];
  /** Ziel des QR-Codes (PayPal-Link) oder null für das Platzhalter-Feld. */
  qrUrl: string | null;
}

/** Geladene Bilder je Commander-Name - getrennt vom Zeichnen, damit Tippen im Formular nicht neu lädt. */
export type FlyerBilder = Map<string, HTMLImageElement>;

/** Alles, was eine Karte im alten Rahmen braucht. */
export interface KartenSpec {
  name: string;
  kosten: string[];
  farbe: string;
  /** Gezeichnetes Artwork (Witz-Karten), sonst Bild bzw. Platzhalter-Landschaft. */
  art?: (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void;
  typ: string;
  regel?: string;
  flavor?: string;
  wert?: string;
}

/** Farbe, Kosten und Bild der drei Witz-Karten - die Texte kommen aus FlyerTexte.witzKarten. */
const WITZ_KARTEN: { farbe: string; kosten: string[]; art: KartenSpec['art'] }[] = [
  { farbe: 'U', kosten: ['U', 'U'], art: artSpende },
  { farbe: 'R', kosten: ['R', 'R', 'R'], art: artRetter },
  { farbe: 'G', kosten: ['G'], art: artPizza },
];

/** Lädt die Kartenbilder (über den Bild-Proxy als data:-URL, sonst vergiftet es das Canvas). */
export async function ladeFlyerBilder(commanders: FlyerCommander[]): Promise<FlyerBilder> {
  const map: FlyerBilder = new Map();
  await Promise.all(
    commanders.map(async (c) => {
      if (!c.imageUrl) return;
      const dataUrl = await kartenBildAlsDataUrl(c.imageUrl);
      const img = dataUrl ? await bildAusDataUrl(dataUrl) : null;
      if (img) map.set(c.name, img);
    }),
  );
  return map;
}

export async function ladeFlyerQr(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return null;
  try {
    const dataUrl = await QRCode.toDataURL(url, {
      width: 600,
      margin: 0,
      errorCorrectionLevel: 'M',
      color: { dark: '#1b120bff', light: '#ffffffff' },
    });
    return await bildAusDataUrl(dataUrl);
  } catch {
    return null;
  }
}

/** Zeichnet die ganze Seite. Setzt die Pixelgröße des Canvas selbst. */
export async function zeichneFlyer(
  canvas: HTMLCanvasElement,
  daten: FlyerDaten,
  bilder: FlyerBilder,
  qr: HTMLImageElement | null,
): Promise<void> {
  await manaSchriftLaden();
  canvas.width = FLYER_W * FLYER_SCALE;
  canvas.height = FLYER_H * FLYER_SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(FLYER_SCALE, 0, 0, FLYER_SCALE, 0, 0);
  grund(ctx);

  pergament(ctx);
  seitenrahmen(ctx);
  const t = daten.texte;
  const kopfEnde = kopf(ctx, daten, bilder);

  // "Für euch komplett kostenlos!"
  let y = kopfEnde + 72;
  ctx.fillStyle = INK;
  ctx.font = `700 54px ${SERIF}`;
  mitte(ctx, t.free, FLYER_W / 2, y);
  ctx.font = `400 24px ${SERIF}`;
  ctx.fillStyle = INK_SOFT;
  const zeilen = umbrich(ctx, t.freeText, 900);
  zeilen.forEach((z, i) => mitte(ctx, z, FLYER_W / 2, y + 44 + i * 32));
  y += 44 + zeilen.length * 32;

  // Drei Witz-Karten
  const kw = 290;
  const kh = Math.round(kw * (88 / 63));
  const luecke = 50;
  const kx0 = (FLYER_W - 3 * kw - 2 * luecke) / 2;
  const ky = y + 4;
  WITZ_KARTEN.forEach((k, i) => {
    const text = t.witzKarten[i];
    if (!text) return;
    const x = kx0 + i * (kw + luecke);
    ctx.save();
    ctx.shadowColor = 'rgba(60,35,10,0.4)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 8;
    karte(
      ctx,
      x,
      ky,
      kw,
      kh,
      {
        name: text.name,
        kosten: k.kosten,
        farbe: k.farbe,
        art: k.art,
        typ: text.typ,
        regel: text.regel,
        flavor: text.flavor,
        wert: text.wert,
      },
      `00${i + 1}/003 M`,
    );
    ctx.restore();
  });

  // QR-Code + Anleitung
  const qrY = ky + kh + 40;
  const fussY = FLYER_H - 140;
  const qrSeite = Math.min(290, fussY - 30 - qrY);
  qrKarte(ctx, 130, qrY, qrSeite, t, qr);
  anleitung(ctx, 130 + qrSeite + 56, qrY + 4, FLYER_W - 130 - (130 + qrSeite + 56), t);

  // Fuß
  trenner(ctx, fussY);
  ctx.fillStyle = INK;
  ctx.font = `italic 400 26px ${SERIF}`;
  const dank = umbrich(ctx, t.thanks, 1040);
  dank.forEach((z, i) => mitte(ctx, z, FLYER_W / 2, fussY + 44 + i * 32));
  ctx.fillStyle = 'rgba(43,29,18,0.5)';
  ctx.font = `500 14px ${SANS}`;
  mitte(ctx, t.footer, FLYER_W / 2, FLYER_H - 50);
}

export function grund(ctx: CanvasRenderingContext2D): void {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
}

// ---------------------------------------------------------------------------
// Hintergrund und Rahmen
// ---------------------------------------------------------------------------

export function pergament(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = PARCHMENT;
  ctx.fillRect(0, 0, FLYER_W, FLYER_H);
  const v = ctx.createRadialGradient(
    FLYER_W / 2,
    FLYER_H / 2,
    FLYER_H * 0.25,
    FLYER_W / 2,
    FLYER_H / 2,
    FLYER_H * 0.75,
  );
  v.addColorStop(0, 'rgba(255,248,230,0)');
  v.addColorStop(1, 'rgba(150,105,45,0.28)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, FLYER_W, FLYER_H);

  // Sprenkel mit festem Startwert, damit jedes Zeichnen gleich aussieht.
  const rnd = zufall(20261212);
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * FLYER_W;
    const y = rnd() * FLYER_H;
    const r = rnd() * 1.6 + 0.3;
    ctx.fillStyle = `rgba(110,75,35,${(rnd() * 0.12).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function seitenrahmen(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = INK;
  ctx.lineWidth = 5;
  rr(ctx, 26, 26, FLYER_W - 52, FLYER_H - 52, 22);
  ctx.stroke();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 2;
  rr(ctx, 38, 38, FLYER_W - 76, FLYER_H - 76, 16);
  ctx.stroke();
  for (const [x, y] of [
    [38, 38],
    [FLYER_W - 38, 38],
    [38, FLYER_H - 38],
    [FLYER_W - 38, FLYER_H - 38],
  ]) {
    raute(ctx, x, y, 11, GOLD);
  }
}

export function trenner(ctx: CanvasRenderingContext2D, y: number): void {
  const cx = FLYER_W / 2;
  const g = ctx.createLinearGradient(cx - 330, 0, cx + 330, 0);
  g.addColorStop(0, 'rgba(176,128,47,0)');
  g.addColorStop(0.5, GOLD);
  g.addColorStop(1, 'rgba(176,128,47,0)');
  ctx.strokeStyle = g;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - 330, y);
  ctx.lineTo(cx - 22, y);
  ctx.moveTo(cx + 22, y);
  ctx.lineTo(cx + 330, y);
  ctx.stroke();
  raute(ctx, cx, y, 9, GOLD);
  raute(ctx, cx - 16, y, 4, GOLD);
  raute(ctx, cx + 16, y, 4, GOLD);
}

// ---------------------------------------------------------------------------
// Kopf mit Kartenfächer
// ---------------------------------------------------------------------------

/** Zeichnet den dunklen Kopf und liefert sein unteres Ende. */
function kopf(ctx: CanvasRenderingContext2D, daten: FlyerDaten, bilder: FlyerBilder): number {
  const x = 60;
  const y = 60;
  const w = FLYER_W - 120;
  const t = daten.texte;
  const cw = 176;
  const ch = Math.round(cw * (88 / 63));
  const h = 40 + ch + 36 + 236;

  ctx.save();
  ctx.shadowColor = 'rgba(40,25,10,0.45)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  rr(ctx, x, y, w, h, 28);
  const bg = ctx.createLinearGradient(0, y, 0, y + h);
  bg.addColorStop(0, '#22170f');
  bg.addColorStop(1, '#0e0906');
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(226,191,110,0.7)';
  ctx.lineWidth = 2;
  rr(ctx, x + 12, y + 12, w - 24, h - 24, 20);
  ctx.stroke();

  // Warmes Licht hinter den Karten
  const glow = ctx.createRadialGradient(FLYER_W / 2, y + 200, 20, FLYER_W / 2, y + 200, 420);
  glow.addColorStop(0, 'rgba(226,170,80,0.35)');
  glow.addColorStop(1, 'rgba(226,170,80,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, w, h);

  // Fünf echte Karten im Fächer, die mittlere obenauf.
  const platzhalter = ['W', 'U', 'B', 'R', 'G'];
  const abstand = 186;
  for (const i of [0, 4, 1, 3, 2]) {
    const off = i - 2;
    const cx = FLYER_W / 2 + off * abstand;
    const cy = y + 40 + ch / 2 + off * off * 8;
    const c = daten.commanders[i] ?? null;
    const bild = c ? bilder.get(c.name) : undefined;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((off * 6 * Math.PI) / 180);
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    if (bild) {
      kartenbild(ctx, bild, -cw / 2, -ch / 2, cw, ch);
    } else {
      karte(ctx, -cw / 2, -ch / 2, cw, ch, {
        name: '',
        kosten: [],
        farbe: c ? rahmenFarbe(c.colors) : platzhalter[i],
        typ: '',
      });
    }
    ctx.restore();
  }

  let ty = y + 40 + ch + 36 + 44;
  ctx.fillStyle = GOLD_LIGHT;
  ctx.font = `700 17px ${SANS}`;
  gesperrt(ctx, t.kicker.toUpperCase(), FLYER_W / 2, ty, 5);
  ty += 76;
  ctx.fillStyle = '#fbf3df';
  ctx.font = `700 ${passend(ctx, t.headline, w - 120, 84, `700 {}px ${SERIF}`)}px ${SERIF}`;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 10;
  mitte(ctx, t.headline, FLYER_W / 2, ty);
  ctx.restore();
  ty += 44;
  ctx.fillStyle = 'rgba(251,243,223,0.78)';
  ctx.font = `400 23px ${SERIF}`;
  mitte(ctx, t.subtitle, FLYER_W / 2, ty);
  manaReihe(ctx, ['W', 'U', 'B', 'R', 'G'], FLYER_W / 2, ty + 26, 32);
  return y + h;
}

// ---------------------------------------------------------------------------
// Karten
// ---------------------------------------------------------------------------

/** Ein echtes Kartenbild mit den runden Ecken einer gedruckten Karte. */
function kartenbild(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  rr(ctx, x, y, w, h, w * 0.047);
  ctx.fillStyle = CARD_BLACK;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.save();
  rr(ctx, x, y, w, h, w * 0.047);
  ctx.clip();
  ctx.drawImage(img, x, y, w, h);
  ctx.restore();
}

/** Hellere Fassung der Rahmenfarbe für Titel-, Typ- und Wertleiste sowie das Textfeld. */
const TONE: Record<string, { leiste: [string, string]; text: string }> = {
  W: { leiste: ['#fbf7ea', '#e4dcc4'], text: '#f7f2e4' },
  U: { leiste: ['#e3eef8', '#b9cfe4'], text: '#e6eef4' },
  B: { leiste: ['#e6e0dc', '#bfb5ae'], text: '#e2dcd8' },
  R: { leiste: ['#fae6dc', '#e8bba6'], text: '#f4e2d8' },
  G: { leiste: ['#e4efe0', '#b9d2b2'], text: '#e2ebdd' },
  M: { leiste: ['#f8edcc', '#e0c98a'], text: '#f5ecd2' },
  C: { leiste: ['#eeece8', '#cfcac2'], text: '#ebe8e2' },
};

const KARTEN_TITEL =
  "'Beleren', 'Avenir Next Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
const KARTEN_TEXT = "'MPlantin', 'Plantin', 'Times New Roman', Georgia, serif";

/**
 * Eine Karte im heutigen Rahmen: dünner schwarzer Rand, strukturierter Farbrahmen, abgerundete
 * Titel- und Typleiste mit Fase, Bild mit feinem Rahmen, getöntes Textfeld, Wert-Kasten unten
 * rechts und die weiße Sammlerzeile im Rand.
 */
export function karte(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  k: KartenSpec,
  nummer?: string,
): void {
  const [hell, dunkel] = FRAME[k.farbe] ?? FRAME['C'];
  const tone = TONE[k.farbe] ?? TONE['C'];

  rr(ctx, x, y, w, h, w * 0.047);
  ctx.fillStyle = CARD_BLACK;
  ctx.fill();
  ctx.shadowColor = 'transparent';

  const b = w * 0.045;
  const fx = x + b;
  const fy = y + b;
  const fw = w - 2 * b;
  const fh = h - 2 * b - h * 0.04;
  const g = ctx.createLinearGradient(fx, fy, fx + fw, fy + fh);
  g.addColorStop(0, hell);
  g.addColorStop(0.5, dunkel);
  g.addColorStop(1, hell);
  rr(ctx, fx, fy, fw, fh, w * 0.018);
  ctx.fillStyle = g;
  ctx.fill();
  // Struktur im Rahmen (feine Sprenkel wie die Maserung gedruckter Rahmen)
  ctx.save();
  rr(ctx, fx, fy, fw, fh, w * 0.018);
  ctx.clip();
  const rnd = zufall(k.name.length * 97 + 13);
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.10)';
    ctx.fillRect(fx + rnd() * fw, fy + rnd() * fh, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  ctx.restore();

  const pad = w * 0.035;
  const innerX = fx + pad;
  const innerW = fw - 2 * pad;

  // Titelleiste mit Manakosten
  const titelH = h * 0.07;
  const titelY = fy + pad * 0.7;
  leiste(ctx, innerX - pad * 0.35, titelY, innerW + pad * 0.7, titelH, tone.leiste);
  const s = Math.min(titelH * 0.58, (innerW * 0.42) / Math.max(1, k.kosten.length));
  const kosten = k.kosten.slice(0, 7);
  const kostenBreite = kosten.length * (s + 2);
  let sx = innerX + innerW - 4 - kostenBreite + 2;
  for (const sym of kosten) {
    manaSymbol(ctx, sym, sx, titelY + (titelH - s) / 2, s);
    sx += s + 2;
  }
  grund(ctx);
  if (k.name) {
    const maxW = innerW - 10 - kostenBreite - 4;
    ctx.fillStyle = '#111';
    ctx.font = `700 ${passend(ctx, k.name, maxW, titelH * 0.52, `700 {}px ${KARTEN_TITEL}`, 9)}px ${KARTEN_TITEL}`;
    ctx.fillText(kuerze(ctx, k.name, maxW), innerX + 5, titelY + titelH * 0.68);
  }

  // Bildfeld
  const bildY = titelY + titelH + pad * 0.35;
  const bildH = h * 0.43;
  ctx.fillStyle = '#0d0b09';
  ctx.fillRect(innerX - 1.5, bildY - 1.5, innerW + 3, bildH + 3);
  ctx.save();
  ctx.beginPath();
  ctx.rect(innerX, bildY, innerW, bildH);
  ctx.clip();
  if (k.art) {
    k.art(ctx, innerX, bildY, innerW, bildH);
  } else {
    artLandschaft(ctx, innerX, bildY, innerW, bildH);
  }
  ctx.restore();
  grund(ctx);

  // Typzeile mit Set-Symbol
  const typY = bildY + bildH + pad * 0.35;
  const typH = h * 0.062;
  leiste(ctx, innerX - pad * 0.35, typY, innerW + pad * 0.7, typH, tone.leiste);
  if (k.name) setSymbol(ctx, innerX + innerW - typH * 0.45, typY + typH / 2, typH * 0.34);
  if (k.typ) {
    ctx.fillStyle = '#111';
    ctx.font = `700 ${Math.round(typH * 0.5)}px ${KARTEN_TITEL}`;
    ctx.fillText(kuerze(ctx, k.typ, innerW - typH - 10), innerX + 5, typY + typH * 0.68);
  }

  // Textfeld
  const textY = typY + typH + pad * 0.35;
  const textH = fy + fh - pad * 0.6 - textY;
  ctx.fillStyle = tone.text;
  ctx.fillRect(innerX, textY, innerW, textH);
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.lineWidth = 1;
  ctx.strokeRect(innerX + 0.5, textY + 0.5, innerW - 1, textH - 1);

  const zeile = h * 0.048;
  let ty = textY + h * 0.05;
  if (k.regel) {
    ctx.fillStyle = '#111';
    ctx.font = `400 ${Math.round(h * 0.037)}px ${KARTEN_TEXT}`;
    for (const z of umbrich(ctx, k.regel, innerW - 16).slice(0, 4)) {
      ctx.fillText(z, innerX + 8, ty);
      ty += zeile;
    }
    // Trennlinie zwischen Regeltext und Flavor, wie auf gedruckten Karten
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.moveTo(innerX + innerW * 0.2, ty - zeile * 0.55);
    ctx.lineTo(innerX + innerW * 0.8, ty - zeile * 0.55);
    ctx.stroke();
    ty += zeile * 0.2;
  }
  if (k.flavor) {
    ctx.fillStyle = '#222';
    ctx.font = `italic 400 ${Math.round(h * 0.034)}px ${KARTEN_TEXT}`;
    for (const z of umbrich(ctx, k.flavor, innerW - 16).slice(0, 2)) {
      ctx.fillText(z, innerX + 8, ty);
      ty += zeile * 0.9;
    }
  }

  // Wert im Stärke/Widerstand-Kasten unten rechts
  if (k.wert) {
    ctx.font = `700 ${Math.round(h * 0.044)}px ${KARTEN_TITEL}`;
    const bw = Math.max(innerW * 0.26, ctx.measureText(k.wert).width + 24);
    const bh = h * 0.062;
    const bx = fx + fw - pad * 0.2 - bw;
    const by = fy + fh - bh * 0.6;
    leiste(ctx, bx, by, bw, bh, tone.leiste);
    ctx.strokeStyle = dunkel;
    ctx.lineWidth = 2;
    rr(ctx, bx, by, bw, bh, bh * 0.3);
    ctx.stroke();
    ctx.fillStyle = '#111';
    mitte(ctx, k.wert, bx + bw / 2, by + bh * 0.7);
  }

  // Sammlerzeile im schwarzen Rand
  if (k.name) {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    const fs = Math.round(h * 0.022);
    ctx.font = `600 ${fs}px ${SANS}`;
    const links = y + h - b * 0.35 - fs * 1.05;
    ctx.fillText(nummer ?? '', x + b + 2, links);
    ctx.fillText('STF • DE  ✒ Statsfinity', x + b + 2, links + fs * 1.1);
  }
}

/** Set-Symbol in der Typzeile: kleine Raute in Mythic-Orange. */
function setSymbol(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const g = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  g.addColorStop(0, '#f6a33a');
  g.addColorStop(1, '#c2410c');
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.8, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r * 0.8, cy);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** Abgerundete Leiste mit Fase (Titel, Typ, Wert). */
export function leiste(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  farben: [string, string],
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1.5;
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, farben[0]);
  g.addColorStop(1, farben[1]);
  rr(ctx, x, y, w, h, h * 0.32);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 1.2;
  rr(ctx, x, y, w, h, h * 0.32);
  ctx.stroke();
}

function rahmenFarbe(colors: string[]): string {
  const echte = colors.filter((c) => 'WUBRG'.includes(c));
  if (echte.length === 0) return 'C';
  if (echte.length > 1) return 'M';
  return echte[0];
}

function manaSymbole(kosten: string): string[] {
  // Doppelseitige Karten: nur die Vorderseite ("{2}{G} // {3}{G}").
  const vorn = kosten.split('//')[0];
  return [...vorn.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
}

// ---------------------------------------------------------------------------
// Gezeichnete Artworks
// ---------------------------------------------------------------------------

export function nachthimmel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  oben: string,
  unten: string,
  seed: number,
): void {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, oben);
  g.addColorStop(1, unten);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  const rnd = zufall(seed);
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = `rgba(255,240,210,${(0.25 + rnd() * 0.5).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x + rnd() * w, y + rnd() * h * 0.7, rnd() * 1.4 + 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Ein Booster: Folienkörper mit gezackten Schweißnähten oben und unten, Goldring als Logo. */
export function booster(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  winkel: number,
  farbe: string,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((winkel * Math.PI) / 180);
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  const naht = h * 0.08;
  const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
  g.addColorStop(0, farbe);
  g.addColorStop(0.45, aufhellen(farbe));
  g.addColorStop(1, farbe);
  ctx.fillStyle = g;
  ctx.fillRect(-w / 2, -h / 2 + naht, w, h - 2 * naht);
  ctx.shadowColor = 'transparent';
  for (const top of [-h / 2, h / 2 - naht]) {
    ctx.fillStyle = '#b9b4ab';
    ctx.fillRect(-w / 2, top, w, naht);
    ctx.fillStyle = '#8d8880';
    for (let i = 0; i < 10; i++) ctx.fillRect(-w / 2 + (i * w) / 10 + 1, top + 1, w / 20, naht - 2);
  }
  ctx.strokeStyle = '#f1c766';
  ctx.lineWidth = Math.max(2, w * 0.07);
  ctx.beginPath();
  ctx.arc(0, 0, w * 0.2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function aufhellen(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.min(255, Math.round(v + (255 - v) * 0.3));
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

function artSpende(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  nachthimmel(ctx, x, y, w, h, '#1d2f55', '#0c1530', 7);
  const bw = w * 0.27;
  const bh = h * 0.72;
  booster(ctx, x + w * 0.27, y + h * 0.55, bw, bh, -12, '#2f6fb5');
  booster(ctx, x + w * 0.73, y + h * 0.55, bw, bh, 12, '#2f6fb5');
  booster(ctx, x + w * 0.5, y + h * 0.52, bw, bh, 0, '#6a3fa6');
}

function artRetter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  nachthimmel(ctx, x, y, w, h, '#4a1a12', '#1e0906', 11);
  const bw = w * 0.17;
  const bh = h * 0.42;
  const farben = ['#c4432c', '#e0682f', '#b5382a', '#d9572e'];
  // Pyramide aus 12 Boostern: 5 / 4 / 3 Reihen von unten.
  const reihen = [5, 4, 3];
  let n = 0;
  reihen.forEach((anzahl, r) => {
    const cy = y + h * 0.8 - r * bh * 0.55;
    for (let i = 0; i < anzahl; i++) {
      const cx = x + w / 2 + (i - (anzahl - 1) / 2) * bw * 1.05;
      booster(ctx, cx, cy, bw, bh, ((n * 37) % 15) - 7, farben[n % farben.length]);
      n++;
    }
  });
  // Krone obenauf
  const kx = x + w / 2;
  const ky = y + h * 0.8 - 2 * bh * 0.55 - bh * 0.62;
  const kb = w * 0.18;
  ctx.fillStyle = '#f1c766';
  ctx.strokeStyle = '#8a6418';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(kx - kb / 2, ky + kb * 0.45);
  ctx.lineTo(kx - kb / 2, ky);
  ctx.lineTo(kx - kb / 4, ky + kb * 0.22);
  ctx.lineTo(kx, ky - kb * 0.08);
  ctx.lineTo(kx + kb / 4, ky + kb * 0.22);
  ctx.lineTo(kx + kb / 2, ky);
  ctx.lineTo(kx + kb / 2, ky + kb * 0.45);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function artPizza(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  nachthimmel(ctx, x, y, w, h, '#1f4a2e', '#0b2414', 23);
  const cx = x + w / 2;
  const top = y + h * 0.14;
  const breit = w * 0.5;
  const spitze = y + h * 0.9;
  // Rand
  ctx.fillStyle = '#c98a3a';
  rr(ctx, cx - breit / 2 - 6, top - 6, breit + 12, h * 0.1, 8);
  ctx.fill();
  // Käse
  ctx.fillStyle = '#f3c44f';
  ctx.beginPath();
  ctx.moveTo(cx - breit / 2, top + h * 0.06);
  ctx.lineTo(cx + breit / 2, top + h * 0.06);
  ctx.lineTo(cx, spitze);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#d9a23a';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Salami
  ctx.fillStyle = '#b8322a';
  for (const [dx, dy, r] of [
    [-0.12, 0.3, 0.055],
    [0.1, 0.27, 0.05],
    [0.01, 0.47, 0.048],
    [-0.04, 0.66, 0.035],
  ]) {
    ctx.beginPath();
    ctx.arc(cx + dx * w, y + dy * h, r * w, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Platzhalter-Artwork für eine leere Karte: Berge und Sonne. */
function artLandschaft(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.fillStyle = '#3a2e3f';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#56465c';
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x + w * 0.3, y + h * 0.45);
  ctx.lineTo(x + w * 0.5, y + h * 0.7);
  ctx.lineTo(x + w * 0.72, y + h * 0.35);
  ctx.lineTo(x + w, y + h * 0.8);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = GOLD_LIGHT;
  ctx.beginPath();
  ctx.arc(x + w * 0.8, y + h * 0.25, w * 0.06, 0, Math.PI * 2);
  ctx.fill();
}

// ---------------------------------------------------------------------------
// QR-Code und Anleitung
// ---------------------------------------------------------------------------

function qrKarte(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  seite: number,
  t: FlyerTexte,
  qr: HTMLImageElement | null,
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(60,35,10,0.35)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  rr(ctx, x, y, seite, seite, 22);
  ctx.fillStyle = CARD_BLACK;
  ctx.fill();
  ctx.restore();
  const b = 16;
  rr(ctx, x + b, y + b, seite - 2 * b, seite - 2 * b, 10);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  const innen = seite - 2 * b - 28;
  const qx = x + b + 14;
  const qy = y + b + 14;
  if (qr) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qr, qx, qy, innen, innen);
    ctx.imageSmoothingEnabled = true;
    return;
  }
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = 'rgba(90,69,50,0.6)';
  ctx.lineWidth = 2;
  rr(ctx, qx, qy, innen, innen, 8);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = INK_SOFT;
  ctx.font = `400 21px ${SERIF}`;
  const zeilen = umbrich(ctx, t.qrPlaceholder, innen - 40);
  zeilen.forEach((z, i) =>
    mitte(ctx, z, x + seite / 2, qy + innen / 2 - ((zeilen.length - 1) * 28) / 2 + i * 28 + 7),
  );
}

function anleitung(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  t: FlyerTexte,
): void {
  ctx.fillStyle = INK;
  ctx.font = `700 40px ${SERIF}`;
  ctx.fillText(t.howTitle, x, y + 34);
  let sy = y + 62;
  t.steps.forEach((step, i) => {
    // Die Schritte nummerieren generische Manasymbole {1} {2} {3}.
    manaSymbol(ctx, String(i + 1), x, sy, 36);
    grund(ctx);
    ctx.fillStyle = INK;
    ctx.font = `700 24px ${SERIF}`;
    ctx.fillText(step.title, x + 52, sy + 26);
    ctx.fillStyle = INK_SOFT;
    ctx.font = `400 21px ${SERIF}`;
    const zeilen = umbrich(ctx, step.text, w - 52);
    zeilen.forEach((z, j) => ctx.fillText(z, x + 52, sy + 54 + j * 26));
    sy += 46 + zeilen.length * 26 + 12;
  });
}

export function manaReihe(
  ctx: CanvasRenderingContext2D,
  symbole: string[],
  cx: number,
  y: number,
  groesse: number,
): void {
  const gap = groesse * 0.35;
  const breite = symbole.length * groesse + (symbole.length - 1) * gap;
  let x = cx - breite / 2;
  for (const s of symbole) {
    manaSymbol(ctx, s, x, y, groesse);
    x += groesse + gap;
  }
  grund(ctx);
}

// ---------------------------------------------------------------------------
// Handwerkszeug
// ---------------------------------------------------------------------------

function zufall(start: number): () => number {
  let seed = start;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function raute(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  farbe: string,
): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fillStyle = farbe;
  ctx.fill();
}

export function rr(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function mitte(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number): void {
  ctx.fillText(text, cx - ctx.measureText(text).width / 2, y);
}

/** Zentrierter Text mit Sperrung (Buchstabenabstand), Zeichen für Zeichen gesetzt. */
export function gesperrt(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  y: number,
  sperr: number,
): void {
  const zeichen = [...text];
  const breite =
    zeichen.reduce((s, z) => s + ctx.measureText(z).width, 0) + sperr * (zeichen.length - 1);
  let x = cx - breite / 2;
  for (const z of zeichen) {
    ctx.fillText(z, x, y);
    x += ctx.measureText(z).width + sperr;
  }
}

/** Größte Schriftgröße ≤ max, bei der der Text in die Breite passt. `muster` enthält "{}". */
export function passend(
  ctx: CanvasRenderingContext2D,
  text: string,
  breite: number,
  max: number,
  muster: string,
  min = 12,
): number {
  let size = Math.round(max);
  while (size > min) {
    ctx.font = muster.replace('{}', String(size));
    if (ctx.measureText(text).width <= breite) break;
    size -= 1;
  }
  return size;
}

function kuerze(ctx: CanvasRenderingContext2D, text: string, breite: number): string {
  if (ctx.measureText(text).width <= breite) return text;
  let kurz = text;
  while (kurz.length > 1 && ctx.measureText(`${kurz}…`).width > breite) kurz = kurz.slice(0, -1);
  return `${kurz.trimEnd()}…`;
}

export function umbrich(ctx: CanvasRenderingContext2D, text: string, breite: number): string[] {
  const zeilen: string[] = [];
  let aktuell = '';
  for (const wort of text.trim().split(/\s+/).filter(Boolean)) {
    const versuch = aktuell ? `${aktuell} ${wort}` : wort;
    if (ctx.measureText(versuch).width <= breite || !aktuell) {
      aktuell = versuch;
    } else {
      zeilen.push(aktuell);
      aktuell = wort;
    }
  }
  if (aktuell) zeilen.push(aktuell);
  return zeilen;
}

/** Das Canvas als A4-PDF (Bild über die ganze Seite). */
export async function flyerAlsPdf(canvas: HTMLCanvasElement): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
  return pdf.output('blob');
}
