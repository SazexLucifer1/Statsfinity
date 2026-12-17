import { Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18nService } from '../i18n.service';
import { AppearanceService } from '../appearance.service';
import { ArtLanguageService } from '../art-language.service';
import { ART_LANGUAGES, ArtLang } from '../art-languages';
import { FAVORITE_COLOR_ORDER, ProfileService } from '../profile.service';
import { Icon } from '../ui/icon/icon';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';

/**
 * Einstellungen des eigenen Kontos als Popup (Wunsch des Users, 17.12.2026): Sprache der App,
 * Sprache der Kartenbilder, Kästen dunkel/hell und Lieblingsfarben. Vorher standen die Felder
 * offen im Profil-Kopf und zogen ihn am Desktop in die Länge. Geöffnet über das Zahnrad unter
 * dem Teilen-Knopf.
 */
@Component({
  selector: 'app-profile-settings-dialog',
  imports: [FormsModule, Icon, ManaSymbol],
  templateUrl: './profile-settings-dialog.html',
  styleUrl: './profile-settings-dialog.scss',
})
export class ProfileSettingsDialog {
  readonly i18n = inject(I18nService);
  readonly appearance = inject(AppearanceService);
  readonly artLanguage = inject(ArtLanguageService);
  readonly profileService = inject(ProfileService);
  readonly artLanguages = ART_LANGUAGES;
  readonly colorOrder = FAVORITE_COLOR_ORDER;
  readonly closed = output<void>();

  readonly showArtHint = signal(false);
  readonly colorsSaving = signal(false);

  setArtLanguage(lang: ArtLang): void {
    void this.artLanguage.setLang(lang);
  }

  isFavoriteColor(color: string): boolean {
    return (this.profileService.profile()?.favoriteColors ?? []).includes(color);
  }

  async toggleColor(color: string): Promise<void> {
    if (this.colorsSaving()) return;
    const current = this.profileService.profile()?.favoriteColors ?? [];
    const next = current.includes(color) ? current.filter((c) => c !== color) : [...current, color];
    this.colorsSaving.set(true);
    await this.profileService.setFavoriteColors(next);
    this.colorsSaving.set(false);
  }
}
