/**
 * Erzeugt public/fonts/mana.woff2: die Mana-Schriftart (Paket mana-font) nur mit den Zeichen, die
 * die App wirklich anzeigt.
 *
 * Die volle Schrift hat über 1000 Zeichen (Set-Symbole, Gilden, Planeswalker …) und wiegt 187 kB.
 * Angezeigt werden aber nur Manasymbole, und welche das sein können, legt manaKlasse() in
 * src/app/ui/mana-symbol/mana-symbol.ts fest: Farben, farblos, Zahlen bis 99, X, Energie, Schnee,
 * Tap und Hybrid-/Phyrexia-Symbole. Performance-Prüfung 21.12.2026.
 *
 * Welche Zeichen zu diesen Klassen gehören, steht nicht hier, sondern wird aus den Sass-Dateien
 * des Pakets gelesen (dieselben, die src/styles/_mana.scss einbindet) - so passen Schrift und
 * Zeichenzuordnung auch nach einem Update des Pakets zusammen. Wer manaKlasse() um eine neue Klasse
 * erweitert, erweitert ERLAUBT unten mit, sonst bleibt das Symbol leer.
 *
 * Läuft bei jedem start/build/test (package.json, version:generate), die Datei ist gitignored.
 */
const fs = require('fs');
const path = require('path');
const sass = require('sass');
const subsetFont = require('subset-font');

const root = path.join(__dirname, '..');
const quelle = path.join(root, 'node_modules/mana-font/fonts/mana.woff2');
const ziel = path.join(root, 'public/fonts/mana.woff2');

/** Jede Klasse, die manaToken() erzeugen kann, plus die beiden Zusätze aus manaKlasse(). */
const ERLAUBT = /^([wubrgcxes]|tap|\d{1,2}|[wubrg0-9]+[wubrgp]|cost|shadow)$/;

function zeichenAusSass() {
  const css = sass.compileString(
    "@use 'mana-font/sass/core'; @use 'mana-font/sass/icons'; @use 'mana-font/sass/cost';",
    { loadPaths: [path.join(root, 'node_modules')] },
  ).css;

  const zeichen = new Set();
  for (const [, selektoren, block] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const inhalt = block.match(/content:\s*"([^"]*)"/);
    if (!inhalt) continue;
    const passt = selektoren.split(',').some((sel) => {
      const klassen = [...sel.matchAll(/\.ms-([a-z0-9-]+)/g)].map((m) => m[1]);
      return klassen.length > 0 && klassen.every((k) => ERLAUBT.test(k));
    });
    if (!passt) continue;
    // Sass schreibt Zeichen aus dem privaten Bereich teils als "\e600", teils direkt.
    const text = inhalt[1].replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    );
    for (const z of text) zeichen.add(z);
  }
  return [...zeichen].join('');
}

async function main() {
  const text = zeichenAusSass();
  // Fehlt etwas Grundlegendes, lieber laut abbrechen als stumm leere Symbole ausliefern.
  if (text.length < 25)
    throw new Error(`Nur ${text.length} Mana-Zeichen gefunden - Paketaufbau geändert?`);
  const voll = fs.readFileSync(quelle);
  const klein = await subsetFont(voll, text, { targetFormat: 'woff2' });
  fs.mkdirSync(path.dirname(ziel), { recursive: true });
  fs.writeFileSync(ziel, klein);
  console.log(
    `Mana-Schrift erzeugt: ${text.length} Zeichen, ${(klein.length / 1024).toFixed(1)} kB statt ${(voll.length / 1024).toFixed(0)} kB`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
