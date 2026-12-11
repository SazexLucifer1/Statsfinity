import {
  CARD_BLACK,
  FLYER_H,
  FLYER_SCALE,
  FLYER_W,
  GOLD_LIGHT,
  INK,
  INK_SOFT,
  KartenSpec,
  SANS,
  SERIF,
  booster,
  gesperrt,
  grund,
  karte,
  mitte,
  nachthimmel,
  passend,
  pergament,
  rr,
  seitenrahmen,
  trenner,
  umbrich,
} from './event-flyer-canvas';
import { manaSchriftLaden, manaSymbol } from './steckbrief-canvas';

/**
 * Zweite Seite zum Draft-Abend: wie der Draft abläuft und welche Bonusregeln für Commander beim
 * Deckbau gelten (nach den offiziellen Release Notes zu Mystery Booster: Commander Edition).
 * Gleiches Format und gleiche Bausteine wie der Flyer (event-flyer-canvas.ts); alle Texte kommen
 * fertig übersetzt herein.
 */

export interface RegelKarte {
  name: string;
  typ: string;
  regel: string;
  flavor: string;
}

export interface RegelTexte {
  kicker: string;
  headline: string;
  subtitle: string;
  /** Beschriftungen unter den drei Boostern, z.B. "Booster 1 · nach links". */
  packs: string[];
  draftTitle: string;
  draftSteps: { title: string; text: string }[];
  deckTitle: string;
  deckSteps: { title: string; text: string }[];
  bonusTitle: string;
  /** Genau drei: Partner, Farb-Emblem, Rulebreaker. */
  karten: RegelKarte[];
  tipsTitle: string;
  tips: string[];
  footer: string;
}

const REGEL_KARTEN: { farbe: string; kosten: string[]; art: KartenSpec['art'] }[] = [
  { farbe: 'W', kosten: ['W'], art: artPartner },
  { farbe: 'M', kosten: ['W', 'U'], art: artEmblem },
  { farbe: 'C', kosten: ['C'], art: artRulebreaker },
];

export async function zeichneRegeln(canvas: HTMLCanvasElement, t: RegelTexte): Promise<void> {
  await manaSchriftLaden();
  canvas.width = FLYER_W * FLYER_SCALE;
  canvas.height = FLYER_H * FLYER_SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(FLYER_SCALE, 0, 0, FLYER_SCALE, 0, 0);
  grund(ctx);
  pergament(ctx);
  seitenrahmen(ctx);

  const kopfEnde = kopf(ctx, t);

  // Zwei Spalten: Draft | Deckbau
  const spalteY = kopfEnde + 36;
  const links = 100;
  const rechts = FLYER_W / 2 + 30;
  const breite = FLYER_W / 2 - 130;
  const endeLinks = schritte(ctx, links, spalteY, breite, t.draftTitle, t.draftSteps);
  const endeRechts = schritte(ctx, rechts, spalteY, breite, t.deckTitle, t.deckSteps);
  ctx.strokeStyle = 'rgba(176,128,47,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(FLYER_W / 2, spalteY + 10);
  ctx.lineTo(FLYER_W / 2, Math.max(endeLinks, endeRechts) - 10);
  ctx.stroke();

  // Bonusregeln als Karten
  let y = Math.max(endeLinks, endeRechts) + 16;
  trenner(ctx, y);
  y += 54;
  ctx.fillStyle = INK;
  ctx.font = `700 44px ${SERIF}`;
  mitte(ctx, t.bonusTitle, FLYER_W / 2, y);
  y += 22;
  const kw = 270;
  const kh = Math.round(kw * (88 / 63));
  const luecke = 50;
  const kx0 = (FLYER_W - 3 * kw - 2 * luecke) / 2;
  REGEL_KARTEN.forEach((k, i) => {
    const text = t.karten[i];
    if (!text) return;
    ctx.save();
    ctx.shadowColor = 'rgba(60,35,10,0.4)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 8;
    karte(
      ctx,
      kx0 + i * (kw + luecke),
      y,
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
      },
      `00${i + 1}/003 R`,
    );
    ctx.restore();
  });
  y += kh + 28;

  // Gut zu wissen
  tipps(ctx, 100, y, FLYER_W - 200, t);

  ctx.fillStyle = 'rgba(43,29,18,0.5)';
  ctx.font = `500 14px ${SANS}`;
  mitte(ctx, t.footer, FLYER_W / 2, FLYER_H - 50);
}

/** Dunkler Kopf mit drei Boostern und der Passrichtung darunter. */
function kopf(ctx: CanvasRenderingContext2D, t: RegelTexte): number {
  const x = 60;
  const y = 60;
  const w = FLYER_W - 120;
  const h = 400;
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
  const glow = ctx.createRadialGradient(FLYER_W / 2, y + 110, 20, FLYER_W / 2, y + 110, 400);
  glow.addColorStop(0, 'rgba(226,170,80,0.3)');
  glow.addColorStop(1, 'rgba(226,170,80,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, w, h);

  // Drei Booster, darunter Pfeil und Richtung
  const farben = ['#2f6fb5', '#6a3fa6', '#c4432c'];
  const richtung = [-1, 1, -1];
  const abstand = 300;
  for (let i = 0; i < 3; i++) {
    const cx = FLYER_W / 2 + (i - 1) * abstand;
    booster(ctx, cx, y + 98, 80, 128, (i - 1) * 4, farben[i]);
    pfeil(ctx, cx, y + 190, richtung[i]);
    ctx.fillStyle = 'rgba(251,243,223,0.85)';
    ctx.font = `600 17px ${SANS}`;
    mitte(ctx, t.packs[i] ?? '', cx, y + 224);
  }

  let ty = y + 270;
  ctx.fillStyle = GOLD_LIGHT;
  ctx.font = `700 17px ${SANS}`;
  gesperrt(ctx, t.kicker.toUpperCase(), FLYER_W / 2, ty, 5);
  ty += 58;
  ctx.fillStyle = '#fbf3df';
  ctx.font = `700 ${passend(ctx, t.headline, w - 120, 70, `700 {}px ${SERIF}`)}px ${SERIF}`;
  mitte(ctx, t.headline, FLYER_W / 2, ty);
  ty += 34;
  ctx.fillStyle = 'rgba(251,243,223,0.78)';
  ctx.font = `400 22px ${SERIF}`;
  mitte(ctx, t.subtitle, FLYER_W / 2, ty);
  return y + h;
}

function pfeil(ctx: CanvasRenderingContext2D, cx: number, cy: number, richtung: number): void {
  const l = 70;
  ctx.strokeStyle = GOLD_LIGHT;
  ctx.fillStyle = GOLD_LIGHT;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - (l / 2) * richtung, cy);
  ctx.lineTo(cx + (l / 2 - 10) * richtung, cy);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + (l / 2 + 4) * richtung, cy);
  ctx.lineTo(cx + (l / 2 - 14) * richtung, cy - 10);
  ctx.lineTo(cx + (l / 2 - 14) * richtung, cy + 10);
  ctx.closePath();
  ctx.fill();
}

/** Überschrift plus nummerierte Schritte mit {1} {2} … ; liefert das untere Ende. */
function schritte(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  titel: string,
  liste: { title: string; text: string }[],
): number {
  ctx.fillStyle = INK;
  ctx.font = `700 38px ${SERIF}`;
  ctx.fillText(titel, x, y + 32);
  let sy = y + 60;
  liste.forEach((step, i) => {
    manaSymbol(ctx, String(i + 1), x, sy, 32);
    grund(ctx);
    ctx.fillStyle = INK;
    ctx.font = `700 22px ${SERIF}`;
    ctx.fillText(step.title, x + 46, sy + 23);
    ctx.fillStyle = INK_SOFT;
    ctx.font = `400 19px ${SERIF}`;
    const zeilen = umbrich(ctx, step.text, w - 46);
    zeilen.forEach((z, j) => ctx.fillText(z, x + 46, sy + 49 + j * 24));
    sy += 40 + zeilen.length * 24 + 12;
  });
  return sy;
}

function tipps(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  t: RegelTexte,
): void {
  ctx.fillStyle = INK;
  ctx.font = `700 30px ${SERIF}`;
  ctx.fillText(t.tipsTitle, x, y + 24);
  // Zwei Spalten, damit die Liste unter die Karten passt
  const spalten = 2;
  const luecke = 40;
  const sw = (w - luecke) / spalten;
  const proSpalte = Math.ceil(t.tips.length / spalten);
  ctx.font = `400 18px ${SERIF}`;
  for (let s = 0; s < spalten; s++) {
    const sx = x + s * (sw + luecke);
    let ty = y + 60;
    for (const tip of t.tips.slice(s * proSpalte, (s + 1) * proSpalte)) {
      ctx.fillStyle = CARD_BLACK;
      ctx.beginPath();
      ctx.arc(sx + 6, ty - 6, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = INK_SOFT;
      ctx.font = `400 18px ${SERIF}`;
      const zeilen = umbrich(ctx, tip, sw - 22);
      zeilen.forEach((z, j) => ctx.fillText(z, sx + 20, ty + j * 23));
      ty += zeilen.length * 23 + 10;
    }
  }
}

// ---------------------------------------------------------------------------
// Gezeichnete Artworks der Regel-Karten
// ---------------------------------------------------------------------------

/** Zwei gleiche Karten Seite an Seite: Partner. */
function artPartner(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  nachthimmel(ctx, x, y, w, h, '#4b4230', '#1b160d', 31);
  const cw = w * 0.3;
  const ch = cw * (88 / 63);
  for (const [dx, winkel] of [
    [-0.17, -8],
    [0.17, 8],
  ] as const) {
    ctx.save();
    ctx.translate(x + w / 2 + dx * w, y + h * 0.55);
    ctx.rotate((winkel * Math.PI) / 180);
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 8;
    rr(ctx, -cw / 2, -ch / 2, cw, ch, 6);
    ctx.fillStyle = '#111';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    rr(ctx, -cw / 2 + 4, -ch / 2 + 4, cw - 8, ch - 8, 4);
    ctx.fillStyle = '#e9e1c6';
    ctx.fill();
    ctx.fillStyle = '#7d6a4c';
    ctx.fillRect(-cw / 2 + 9, -ch / 2 + 16, cw - 18, ch * 0.4);
    ctx.fillStyle = '#f1c766';
    ctx.beginPath();
    ctx.arc(0, -ch / 2 + 16 + ch * 0.2, cw * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/** Goldenes Emblem mit zwei Farbpunkten: eine Farbe dazunehmen. */
function artEmblem(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  nachthimmel(ctx, x, y, w, h, '#2a2340', '#0d0a1a', 41);
  const cx = x + w / 2;
  const cy = y + h * 0.52;
  const r = h * 0.34;
  const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
  g.addColorStop(0, '#fbe39a');
  g.addColorStop(1, '#b0802f');
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = '#6b4a14';
  ctx.lineWidth = 3;
  ctx.stroke();
  const s = r * 0.62;
  manaSymbol(ctx, 'W', cx - s - 4, cy - s / 2, s);
  manaSymbol(ctx, 'U', cx + 4, cy - s / 2, s);
  grund(ctx);
}

/** Zerbrochene Kette: Regeln brechen. */
function artRulebreaker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  nachthimmel(ctx, x, y, w, h, '#3a3a3a', '#111', 53);
  ctx.strokeStyle = '#c9c4bb';
  ctx.lineWidth = 7;
  const glied = (cx: number, cy: number, winkel: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((winkel * Math.PI) / 180);
    rr(ctx, -26, -13, 52, 26, 13);
    ctx.stroke();
    ctx.restore();
  };
  const cy = y + h * 0.55;
  glied(x + w * 0.14, cy + 6, 10);
  glied(x + w * 0.32, cy - 4, -12);
  glied(x + w * 0.68, cy - 4, 12);
  glied(x + w * 0.86, cy + 6, -10);
  // Bruchstelle
  ctx.strokeStyle = '#f1c766';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.5, cy - 40);
  ctx.lineTo(x + w * 0.46, cy - 8);
  ctx.lineTo(x + w * 0.54, cy + 4);
  ctx.lineTo(x + w * 0.49, cy + 40);
  ctx.stroke();
}
