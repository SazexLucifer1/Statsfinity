// Erzeugt src/app/i18n/generated/de.ts und en.ts frisch vor jedem Build/Start - je Sprache EIN
// flaches Wörterbuch aus allen Modulen in src/app/i18n/.
//
// Warum: Die Module halten beide Sprachen bewusst nebeneinander (wer eine ändert, sieht die
// andere). Der Bundler packt eine Datei aber immer ganz in ein Paket - so lagen beide Sprachen
// (~380 kB) im Startpaket, obwohl jeder Besuch nur eine braucht (Performance-Prüfung 21.12.2026).
// Aus den getrennten Dateien lädt I18nService Deutsch gleich mit und Englisch erst bei Bedarf.
//
// Die Module sind TypeScript; übersetzt wird mit dem typescript-Paket aus den devDependencies,
// damit das Skript mit jeder Node-Version läuft (Cloudflare baut nicht zwingend mit einer, die
// TypeScript selbst lesen kann). Ein Key, der in zwei Modulen steht, bricht den Lauf ab - in
// welcher Reihenfolge die Module zusammengelegt werden, soll nie eine Rolle spielen.
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const dir = path.join(__dirname, '..', 'src', 'app', 'i18n');
const outDir = path.join(dir, 'generated');
const LANGS = ['de', 'en'];

const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
  .sort();

const merged = { de: {}, en: {} };
const origin = {};

for (const file of files) {
  const source = fs.readFileSync(path.join(dir, file), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, require);
  for (const table of Object.values(mod.exports)) {
    if (!table || typeof table !== 'object' || !LANGS.every((l) => table[l])) continue;
    for (const lang of LANGS) {
      for (const [key, text] of Object.entries(table[lang])) {
        const where = `${lang}:${key}`;
        if (origin[where] && origin[where] !== file) {
          throw new Error(`i18n-Key "${key}" (${lang}) steht in ${origin[where]} und ${file}.`);
        }
        origin[where] = file;
        merged[lang][key] = text;
      }
    }
  }
}

fs.mkdirSync(outDir, { recursive: true });
for (const lang of LANGS) {
  const content =
    `// Automatisch generiert von scripts/generate-i18n.js - nicht von Hand bearbeiten.\n` +
    `// Texte stehen in src/app/i18n/*.ts.\n` +
    `export const TEXTS: Record<string, string> = ${JSON.stringify(merged[lang], null, 1)};\n`;
  fs.writeFileSync(path.join(outDir, `${lang}.ts`), content);
}
console.log(
  `Übersetzungen generiert: ${Object.keys(merged.de).length} Keys aus ${files.length} Modulen`,
);
