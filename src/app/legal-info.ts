/**
 * Angaben zum Betreiber für Impressum, Datenschutzerklärung, Nutzungsbedingungen und das
 * Meldeformular - die EINE Stelle, an der sie stehen. Ein leerer Wert erscheint auf den
 * Rechtsseiten als gelb markierter Platzhalter, damit eine Lücke sofort auffällt.
 *
 * Statsfinity ist ein privates, nicht-kommerzielles Projekt (keine Werbung, keine Spenden,
 * keine Bezahlfunktionen) - daher keine Umsatzsteuer-ID und kein Gewerbe.
 */
export interface LegalInfo {
  /** Vor- und Nachname des Betreibers. */
  name: string;
  /** Straße und Hausnummer (ladungsfähige Anschrift, kein Postfach). */
  street: string;
  /** Postleitzahl und Ort. */
  city: string;
  /** Kontakt-E-Mail, zugleich Kontaktstelle nach dem Digital Services Act und Ziel des Meldeformulars. */
  email: string;
  /** Optional: Telefonnummer als zweiter schneller Kontaktweg. Leer = wird nicht angezeigt. */
  phone: string;
  /** Zuständige Datenschutz-Aufsichtsbehörde (die des Bundeslands, in dem der Betreiber wohnt). */
  authorityName: string;
  authorityUrl: string;
}

export const LEGAL_INFO: LegalInfo = {
  name: '',
  street: '',
  city: '',
  email: '',
  phone: '',
  authorityName: '',
  authorityUrl: '',
};

/** Stand der Rechtstexte, steht unter jeder Seite. */
export const LEGAL_STAND = '21.12.2026';
