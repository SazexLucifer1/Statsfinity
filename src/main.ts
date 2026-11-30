import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { isModuleLoadError, reloadOnce, showCrashScreen } from './app/app-recovery';

// Die alte Cloudflare-Adresse leitet auf die offizielle Domain um (Wunsch des Users, 30.11.2026).
// Nur genau dieser Name: die PR-Previews (<hash>.mtg-companion.pages.dev) sollen weiter laufen.
// Pfad, ?deck=… und #… wandern mit. Die Anmeldung liegt je Adresse im Browser, auf der Domain
// meldet man sich deshalb einmal neu an.
const ALTE_ADRESSE = 'mtg-companion.pages.dev';
const OFFIZIELLE_ADRESSE = 'https://statsfinity.com';

if (location.hostname === ALTE_ADRESSE) {
  location.replace(OFFIZIELLE_ADRESSE + location.pathname + location.search + location.hash);
} else {
  starten();
}

function starten(): void {
  bootstrapApplication(App, appConfig).catch((err) => {
    console.error(err);
    // Scheitert schon der Start, bleibt sonst nur eine weiße Seite stehen. Nach einem Deploy ist ein
    // veralteter Code-Chunk die wahrscheinlichste Ursache - dann hilft ein einmaliges Neuladen.
    if (isModuleLoadError(err)) {
      reloadOnce('Bootstrap wegen fehlendem Code-Chunk gescheitert');
      return;
    }
    showCrashScreen();
  });
}
