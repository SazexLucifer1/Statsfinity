import { Component, computed, effect, inject, signal } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MtgService } from '../mtg.service';
import { ScryfallCard, ScryfallService, ScryfallSet } from '../scryfall.service';
import { CardDataService } from '../card-data.service';
import { GameSessionService } from '../game-session.service';
import { GroupService } from '../group.service';
import { AuthService } from '../auth.service';
import { PlayerAvatar } from '../player-avatar/player-avatar';
import { DeckService, DeckOwner } from '../deck.service';
import { I18nService } from '../i18n.service';
import { TournamentService } from '../tournament.service';
import { DialogService } from '../dialog.service';
import { StatsAccessService } from '../stats-access.service';
import { GAME_MODES, TEAM_OPTIONS, Match, MatchPlayer, LIVE_TRACKING_START_DATE, DECK_FORMATS, DeckFormat, GameMode } from '../models';
import { ARCHENEMY_OTHERS, DRAW, isPlayerWinner, teamMemberLabel, gameModeLabel } from '../match-utils';
import { CardImage } from '../card-image/card-image';
import { BracketBadge } from '../ui/bracket-badge/bracket-badge';
import { Pager } from '../ui/pager/pager';
import { DeckViewerService } from '../deck-viewer.service';
import { storedDeckBracket } from '../bracket';
import { Icon } from '../ui/icon/icon';
import { GroupSelect } from '../ui/group-select/group-select';
import { ColorFilter } from '../ui/color-filter/color-filter';
import { ColorSelection, EMPTY_COLOR_SELECTION, matchesColorSelection } from '../color-filter-match';
import { DeckVariantService } from '../deck-variant.service';
import { variantLabel } from '../deck-variants';
import { LifeChart } from '../ui/life-chart/life-chart';
import { Cube, GroupCubeList, LifeLog } from '../models';
import { FriendsService } from '../friends.service';
import { ProfileService } from '../profile.service';
import { CustomCommanderService } from '../custom-commander.service';

/** Ein einzelnes Spiel oder eine zu einer Karte zusammengefasste BO3-Turnierpartie (2-3 Einzelspiele) im Verlauf. */
export type HistoryRow =
  | { kind: 'single'; match: Match }
  | {
      kind: 'group';
      tournamentMatchId: string;
      date: string;
      mode: Match['mode'];
      format: Match['format'];
      players: [string, string];
      scores: [number, number];
      games: Match[];
    };

@Component({
  selector: 'app-match-tab',
  imports: [FormsModule, DatePipe, NgTemplateOutlet, PlayerAvatar, CardImage, BracketBadge, Pager, Icon, GroupSelect, LifeChart, ColorFilter],
  templateUrl: './match-tab.html',
  styleUrl: './match-tab.scss',
})
export class MatchTab {
  readonly mtg = inject(MtgService);
  private readonly statsAccess = inject(StatsAccessService);
  readonly session = inject(GameSessionService);
  readonly groupService = inject(GroupService);
  readonly auth = inject(AuthService);
  readonly customCommanders = inject(CustomCommanderService);
  private readonly scryfall = inject(ScryfallService);
  private readonly cardData = inject(CardDataService);
  private readonly deckService = inject(DeckService);
  private readonly variants = inject(DeckVariantService);
  readonly i18n = inject(I18nService);
  readonly tournament = inject(TournamentService);
  private readonly dialog = inject(DialogService);
  private readonly deckViewer = inject(DeckViewerService);

  openTournamentPanel(): void {
    this.tournament.openPanel();
  }

  readonly modes = GAME_MODES;
  readonly formats = DECK_FORMATS;
  readonly teamOptions = TEAM_OPTIONS;

  modeLabel(mode: Match['mode'], format: Match['format']): string {
    return gameModeLabel(mode, format);
  }

  // --- Cubes ---
  readonly newCubeName = signal('');
  readonly newCubeIsCommander = signal(false);

  // Commander-Suche (auch für optionalen Partner/Background)
  readonly searchTarget = signal<{ player: string; slot: 'commander' | 'partner' } | null>(null);
  readonly searchQuery = signal('');
  readonly suggestions = signal<string[]>([]);
  /** Eingabe, zu der suggestions gehört (siehe canCreateCustom()). */
  private readonly suggestionsFor = signal<string | null>(null);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  readonly errorMessage = signal('');
  readonly successMessage = signal('');

  // Draft sets
  readonly draftSearchQuery = signal('');
  readonly draftSuggestions = signal<ScryfallSet[]>([] as any);
  readonly draftYear = signal<number | null>(null);
  private draftTimer: ReturnType<typeof setTimeout> | null = null;

  // --- Freundesspiel (Partie ohne Gruppe) ---

  readonly friends = inject(FriendsService);
  private readonly profileService = inject(ProfileService);

  /** Ich selbst und meine Freunde als Spieler-Chips im Freundesmodus. */
  readonly friendModePlayers = computed(() => {
    const me = this.auth.currentUser();
    const profile = this.profileService.profile();
    const own = me ? [{ userId: me.id, name: profile?.displayName ?? this.i18n.t('match.me'), avatarUrl: profile?.avatarUrl ?? null }] : [];
    return [
      ...own,
      ...this.friends.friends().map((f) => ({ userId: f.otherId, name: f.displayName, avatarUrl: f.avatarUrl })),
    ];
  });

  setFriendMode(on: boolean): void {
    this.session.setFriendMode(on);
    this.closeSearch();
    if (on) {
      this.friends.refresh();
      this.mtg.loadFriendMatches();
    }
  }

  toggleFriendPlayer(fp: { userId: string; name: string }): void {
    this.session.toggleFriendPlayer(fp.name, fp.userId);
    if (this.searchTarget()?.player === fp.name) this.closeSearch();
  }

  // --- Spielerauswahl ---

  togglePlayer(name: string): void {
    this.session.togglePlayer(name);
    if (this.searchTarget()?.player === name) this.closeSearch();
  }

  isSelected(name: string): boolean {
    return this.session.isSelected(name);
  }

  // --- Neuer Spieler direkt im Match-Tab (Wunsch des Users, 21.10.2026) ---

  readonly addingPlayer = signal(false);
  readonly newPlayerName = signal('');
  readonly addingBusy = signal(false);
  readonly newPlayerMessage = signal<string | null>(null);

  /** Legt den Spieler in der Gruppe an (wie im Gruppen-Tab) und wählt ihn gleich für die Runde. */
  async addNewPlayer(): Promise<void> {
    const name = this.newPlayerName().trim();
    if (!name || this.addingBusy()) return;
    const existing = this.mtg.allPlayers().find((p) => p.toLowerCase() === name.toLowerCase());
    if (existing) {
      // Gibt es schon: einfach auswählen statt Fehler.
      if (!this.isSelected(existing)) this.togglePlayer(existing);
      this.cancelNewPlayer();
      return;
    }
    this.addingBusy.set(true);
    const ok = await this.mtg.addPlayer(name);
    this.addingBusy.set(false);
    if (!ok) {
      this.newPlayerMessage.set(this.i18n.t('match.newPlayerFailed'));
      return;
    }
    this.togglePlayer(name);
    this.cancelNewPlayer();
    this.newPlayerMessage.set(this.i18n.t('match.newPlayerAdded', { name }));
  }

  cancelNewPlayer(): void {
    this.addingPlayer.set(false);
    this.newPlayerName.set('');
  }

  // --- Gast-Modus: freie Namenseingabe statt Gruppen-Chips (kein Account nötig) ---

  readonly guestNameInput = signal('');
  readonly guestPlayerNames = signal<string[]>([]);

  addGuestPlayer(): void {
    const name = this.guestNameInput().trim();
    if (!name || this.guestPlayerNames().includes(name)) return;
    this.guestPlayerNames.update((names) => [...names, name]);
    this.session.togglePlayer(name);
    this.guestNameInput.set('');
  }

  removeGuestPlayer(name: string): void {
    this.guestPlayerNames.update((names) => names.filter((n) => n !== name));
    this.session.togglePlayer(name);
  }

  // --- Commander-Suche ---

  openSearch(playerName: string, slot: 'commander' | 'partner' = 'commander'): void {
    this.searchTarget.set({ player: playerName, slot });
    this.searchQuery.set('');
    this.suggestions.set([]);
  }

  closeSearch(): void {
    this.searchTarget.set(null);
    this.searchQuery.set('');
    this.suggestions.set([]);
  }

  onSearchInput(value: string): void {
    this.searchQuery.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(async () => {
      this.suggestions.set(await this.scryfall.autocomplete(value));
      this.suggestionsFor.set(value);
    }, 250);
  }

  assignSearchResult(cardName: string): void {
    const target = this.searchTarget();
    if (!target) return;
    if (target.slot === 'partner') {
      this.assignPartnerCommander(target.player, cardName);
    } else {
      this.assignCommander(target.player, cardName);
    }
  }

  async onDraftSearchInput(value: string): Promise<void> {
    this.draftSearchQuery.set(value);
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => this.updateDraftSuggestions(), 250);
  }

  async filterDraftsByYear(yearParam: string | number | null): Promise<void> {
    const year = yearParam === null || yearParam === '' ? null : Number(yearParam);

    if (yearParam !== null && yearParam !== '' && Number.isNaN(year)) {
      return;
    }

    this.draftYear.set(year);
    await this.updateDraftSuggestions();
  }

  private async updateDraftSuggestions(): Promise<void> {
    const query = this.draftSearchQuery().trim();
    const year = this.draftYear();

    if (!query && year === null) {
      this.draftSuggestions.set([] as any);
      return;
    }

    const results = await this.scryfall.searchSets(query, year);
    this.draftSuggestions.set(results as any);
  }

  selectDraftSet(
    set: { id: string; code?: string; name: string; released_at?: string; set_type?: string } | null
  ): void {
    this.session.selectDraftSet(set);
  }

  assignCommander(playerName: string, commander: string): void {
    this.session.assignCommander(playerName, commander);
    this.closeSearch();
  }

  clearCommander(playerName: string): void {
    this.session.clearCommander(playerName);
  }

  /**
   * Selbst erstellter Commander, den Scryfall nicht kennt (CustomCommanderService): Dialog mit dem
   * Getippten vorbelegt, danach gleich für den Spieler bzw. den Bearbeiten-Entwurf ausgewählt.
   */
  /** Angebot "als eigenen Commander anlegen", sobald etwas getippt ist, das nicht schon genau so vorgeschlagen wird. */
  canCreateCustom(query: string): boolean {
    const q = query.trim();
    if (q.length < 2 || !this.customCommanders.available() || !this.auth.currentUser()) return false;
    // Erst anbieten, wenn die echten Vorschläge zu genau dieser Eingabe da sind - sonst stand der
    // Eintrag kurz allein in der Liste und wurde statt der echten Karte angetippt (Design-Audit 16.12.2026).
    if (query !== this.suggestionsFor() && query !== this.commanderEditSuggestionsFor()) return false;
    const lower = q.toLowerCase();
    return ![...this.suggestions(), ...this.commanderEditSuggestions()].some((s) => s.toLowerCase() === lower);
  }

  createCustomCommander(target: 'search' | 'edit'): void {
    if (target === 'search') {
      const slot = this.searchTarget();
      if (!slot) return;
      this.customCommanders.openCreate(this.searchQuery(), (name) => {
        this.searchTarget.set(slot);
        this.assignSearchResult(name);
      });
    } else {
      const slot = this.commanderEditTarget();
      if (!slot) return;
      this.customCommanders.openCreate(this.commanderEditQuery(), (name) => {
        this.commanderEditTarget.set(slot);
        this.assignCommanderEditResult(name);
      });
    }
  }

  assignPartnerCommander(playerName: string, commander: string): void {
    this.session.assignPartnerCommander(playerName, commander);
    this.closeSearch();
  }

  clearPartnerCommander(playerName: string): void {
    this.session.clearPartnerCommander(playerName);
  }

  // --- Deck-Auswahl (eigenes Deck oder von jemand anderem geliehen) ---

  readonly deckPickerTarget = signal<string | null>(null);
  readonly deckPickerOptions = signal<
    {
      deckId: string;
      deckName: string;
      isPrecon: boolean;
      ownerName?: string;
      commanderName?: string;
      commanderImageUrl?: string | null;
      /** Nur bei fremden privaten Decks: deren Karten sind nicht lesbar, selectDeck() nimmt diese. */
      privateCommanders?: string[];
      createdAt: string;
      preconReleaseYear: number | null;
      /** Nur fuer das Bracket-Abzeichen - siehe storedDeckBracket() in bracket.ts. */
      format: string | null;
      bracket: number | null;
      bracketAuto: number | null;
    }[]
  >([]);
  readonly deckPickerBusy = signal(false);
  readonly deckPickerMessage = signal('');
  /** Suchfeld im Deck-Auswahl-Dialog - filtert nach Deck- oder Commander-Name. */
  readonly deckPickerSearchQuery = signal('');
  /** Jahresfilter im Deck-Auswahl-Dialog - bei Precons das MTGJSON-Release-Jahr, sonst das Anlage-Jahr des Decks. */
  readonly deckPickerYearFilter = signal<number | null>(null);
  /** Bracket-Filter (Mehrfachauswahl 1-5, leer = alle) - bei Spielern mit vielen Decks. */
  readonly deckPickerBrackets = signal<ReadonlySet<number>>(new Set());
  /** Farbfilter auf die Farbidentität des Decks. */
  readonly deckPickerColors = signal<ColorSelection>(EMPTY_COLOR_SELECTION);
  /** Bracket- und Farbfilter aufgeklappt - zugeklappt bleibt die Liste so lang wie bisher. */
  readonly deckPickerFiltersOpen = signal(false);
  /** Farbidentität je Deck-ID für den Farbfilter, nachgeladen wie die Commander-Bilder. */
  readonly deckPickerIdentities = signal<ReadonlyMap<string, string[]>>(new Map());
  /** Variantengruppe je Deck-ID (DeckVariantService) - verknüpfte Decks stehen als eine Zeile da. */
  readonly deckPickerVariantGroups = signal<ReadonlyMap<string, string>>(new Map());
  /** Gewählte Variante je Gruppe (Gruppe -> Deck-ID); ohne Eintrag die erste. */
  readonly deckPickerVariantChoice = signal<Readonly<Record<string, string>>>({});
  readonly bracketLevels = [1, 2, 3, 4, 5] as const;

  readonly deckPickerActiveFilters = computed(
    () => this.deckPickerBrackets().size + (this.deckPickerColors().colors.length > 0 ? 1 : 0),
  );

  toggleDeckPickerBracket(level: number): void {
    this.deckPickerBrackets.update((current) => {
      const next = new Set(current);
      if (next.has(level)) next.delete(level);
      else next.add(level);
      return next;
    });
  }

  /** Bracket der Runde umschalten (neues Match, vor der Deckwahl). */
  toggleMatchBracket(level: number): void {
    this.session.matchBrackets.update((current) => {
      const next = new Set(current);
      if (next.has(level)) next.delete(level);
      else next.add(level);
      return next;
    });
  }

  /**
   * Startet die Deck-Auswahl mit dem Bracket der Runde als Filter - nur im neuen Match und nur bei
   * Commander. Ändern lässt er sich im Filter der Auswahl wie jeder andere.
   */
  private presetDeckPickerBrackets(): void {
    if (this.deckPickerHistoryMode() || this.deckPickerFormat() !== 'Commander') return;
    const brackets = this.session.matchBrackets();
    if (brackets.size > 0) this.deckPickerBrackets.set(new Set(brackets));
  }

  private resetDeckPickerFilters(): void {
    this.deckPickerSearchQuery.set('');
    this.deckPickerYearFilter.set(null);
    this.deckPickerBrackets.set(new Set());
    this.deckPickerColors.set(EMPTY_COLOR_SELECTION);
    this.deckPickerIdentities.set(new Map());
    this.deckPickerVariantGroups.set(new Map());
    this.deckPickerVariantChoice.set({});
  }

  /** Effektives Jahr eines Deck-Picker-Eintrags für den Jahresfilter: bei Precons das echte Release-Jahr, sonst das Anlage-Jahr. */
  private deckPickerYear(option: { isPrecon: boolean; preconReleaseYear: number | null; createdAt: string }): number | null {
    if (option.isPrecon) return option.preconReleaseYear;
    return option.createdAt ? new Date(option.createdAt).getFullYear() : null;
  }

  setDeckPickerYearFilter(yearParam: string | number | null): void {
    if (yearParam === null || yearParam === '') {
      this.deckPickerYearFilter.set(null);
      return;
    }
    const year = Number(yearParam);
    if (Number.isNaN(year)) return;
    this.deckPickerYearFilter.set(year);
  }

  /**
   * Spielformat, auf das die Deck-Auswahl eingeschränkt ist: im Formular „Neues Match" das oben
   * gewählte Format, beim nachträglichen Bearbeiten im Verlauf das Format des bearbeiteten Matches.
   * null (nur bei Kategorie 'Spezialevent', siehe GameSessionService.setMode) heißt „keine
   * Einschränkung" - dann stehen wie bisher alle Decks zur Wahl.
   */
  readonly deckPickerFormat = computed<DeckFormat | null>(() => {
    if (this.deckPickerHistoryMode()) {
      const matchId = this.editingResultMatchId();
      return this.mtg.history().find((m) => m.id === matchId)?.format ?? null;
    }
    return this.session.format();
  });

  /**
   * Sichtbare Deck-Optionen im Auswahl-Dialog: alphabetisch sortiert, gefiltert nach Suchtext
   * (Deck- oder Commander-Name), optionalem Jahr und - fest, nicht abwählbar - dem Spielformat des
   * Matches. In einer Pioneer-Runde soll gar nicht erst ein Commander-Deck auswählbar sein; Decks
   * ohne hinterlegtes Format zählen dabei als „passt nicht" und müssen im Deck einmal gesetzt werden.
   */
  readonly filteredDeckPickerOptions = computed(() => {
    const query = this.deckPickerSearchQuery().trim().toLowerCase();
    const year = this.deckPickerYearFilter();
    const format = this.deckPickerFormat();
    const brackets = this.deckPickerBrackets();
    const colors = this.deckPickerColors();
    const identities = this.deckPickerIdentities();

    return this.deckPickerOptions()
      .filter((o) => format === null || o.format === format)
      .filter((o) => !query || o.deckName.toLowerCase().includes(query) || (o.commanderName?.toLowerCase().includes(query) ?? false))
      .filter((o) => year === null || this.deckPickerYear(o) === year)
      .filter((o) => brackets.size === 0 || brackets.has(storedDeckBracket(o)?.level ?? 0))
      // Unbekannte Farbidentität (z. B. fremdes privates Deck) bleibt drin - lieber eins zu viel
      // anzeigen als ein Deck verstecken, das passen könnte.
      .filter((o) => {
        if (colors.colors.length === 0) return true;
        const identity = identities.get(o.deckId);
        return !identity || matchesColorSelection(identity, colors);
      })
      .sort((a, b) => a.deckName.localeCompare(b.deckName));
  });

  /**
   * Zeilen der Deck-Auswahl: verknüpfte Varianten (Deck-Varianten, z. B. Bracket 4 und 2 desselben
   * Decks) stehen als EINE Zeile mit Umschalter da, damit die Liste kürzer wird. Gefiltert wird
   * vorher je Deck - eine Variante, die nicht passt, fehlt auch im Umschalter.
   */
  readonly deckPickerRows = computed(() => {
    const groups = this.deckPickerVariantGroups();
    const choice = this.deckPickerVariantChoice();
    const rows: DeckPickerRow[] = [];
    const byGroup = new Map<string, (typeof rows)[number]>();
    for (const option of this.filteredDeckPickerOptions()) {
      const group = groups.get(option.deckId);
      const existing = group ? byGroup.get(group) : undefined;
      if (existing) {
        existing.variants.push(option);
        if (choice[group!] === option.deckId) existing.selected = option;
        continue;
      }
      const row = { key: group ?? option.deckId, variants: [option], selected: option };
      if (group) byGroup.set(group, row);
      rows.push(row);
    }
    return rows;
  });

  /** Beschriftung einer Variante im Umschalter: das Bracket, wenn es die Varianten unterscheidet, sonst der Deckname. */
  deckPickerVariantLabel(
    option: { deckName: string; format: string | null; bracket: number | null; bracketAuto: number | null },
    variants: readonly { format: string | null; bracket: number | null; bracketAuto: number | null }[],
  ): string {
    return variantLabel(option.deckName, option, variants);
  }

  chooseDeckPickerVariant(groupKey: string, deckId: string): void {
    this.deckPickerVariantChoice.update((current) => ({ ...current, [groupKey]: deckId }));
  }

  /**
   * Hinweistext, wenn die Liste leer bleibt - unterscheidet „kein Deck in diesem Format" (dann ist
   * der Formatfilter der Grund, und der Text sagt welches Format fehlt) von „Suchtext/Jahr passt nicht".
   */
  readonly deckPickerEmptyHint = computed(() => {
    const format = this.deckPickerFormat();
    if (format !== null && !this.deckPickerOptions().some((o) => o.format === format)) {
      return this.i18n.t('match.deckPickerNoFormatMatch', { format });
    }
    if (this.deckPickerBrackets().size > 0) return this.i18n.t('match.deckPickerNoBracketMatch');
    return this.i18n.t('match.deckPickerNoMatch');
  });
  /** Kartenname (lowercase) -> Scryfall-Daten oder null (nicht gefunden) - Fallback fürs Vorschaubild, wenn das Deck kein individuell gewähltes Artwork hinterlegt hat. */
  readonly deckPickerCards = signal<Record<string, ScryfallCard | null>>({});
  /** true = "Deck ausleihen"-Fluss, in dem zuerst die leihgebende Person und erst danach deren Decks gewählt werden. */
  readonly deckPickerBorrowMode = signal(false);
  /** Andere mitspielende Personen mit eigenem Account, von denen geliehen werden kann - Zwischenschritt vor der eigentlichen Deck-Liste. */
  readonly borrowOwnerOptions = signal<string[]>([]);
  /** Gewählte leihgebende Person im Borrow-Flow, oder null solange noch die Personen-Auswahl angezeigt wird. */
  readonly borrowFromOwner = signal<string | null>(null);
  /**
   * true = der Picker wurde aus dem nachträglichen Commander-Bearbeiten-Panel im Verlauf geöffnet -
   * selectDeck() schreibt dann in commanderDraft statt in die laufende session (siehe saveCommanders).
   */
  readonly deckPickerHistoryMode = signal(false);

  async openOwnDeckPicker(playerName: string, historyMode = false): Promise<void> {
    const userId =
      this.session.selectedPlayers().find((p) => p.name === playerName)?.userId ?? this.mtg.playerUserIds()[playerName];
    const playerId = this.mtg.playerIdFor(playerName);
    if (!userId && !playerId) return;
    const owner: DeckOwner = userId ? { kind: 'user', userId } : { kind: 'player', playerId: playerId! };

    this.deckPickerTarget.set(playerName);
    this.deckPickerHistoryMode.set(historyMode);
    this.deckPickerBorrowMode.set(false);
    this.borrowFromOwner.set(null);
    this.deckPickerMessage.set('');
    this.deckPickerBusy.set(true);
    this.deckPickerCards.set({});
    this.resetDeckPickerFilters();
    this.presetDeckPickerBrackets();

    const options = await this.deckOptionsFor(owner);
    this.deckPickerOptions.set(options);
    if (options.length === 0) {
      this.deckPickerMessage.set(this.i18n.t('match.msg.noOwnDecksImported'));
    }
    this.deckPickerBusy.set(false);
    await this.loadDeckPickerCommanders(options);
  }

  openBorrowDeckPicker(playerName: string, historyMode = false): void {
    this.deckPickerTarget.set(playerName);
    this.deckPickerHistoryMode.set(historyMode);
    this.deckPickerBorrowMode.set(true);
    this.borrowFromOwner.set(null);
    this.deckPickerMessage.set('');
    this.deckPickerOptions.set([]);
    this.resetDeckPickerFilters();
    this.presetDeckPickerBrackets();

    // Im History-Modus (Verlauf bearbeiten) gibt es keine laufende session-Spielerauswahl mehr -
    // dort kommen alle Gruppenmitglieder mit eigenem Deck-Bestand als Leihgeber infrage, nicht nur
    // die (evtl. leere) Auswahl aus dem "Neues Match"-Formular.
    const candidateNames = historyMode ? this.mtg.allPlayers() : this.session.selectedPlayers().map((p) => p.name);
    const others = candidateNames.filter(
      (name) => name !== playerName && (this.mtg.playerUserIds()[name] || this.mtg.playerIdFor(name))
    );

    this.borrowOwnerOptions.set(others);
    if (others.length === 0) {
      this.deckPickerMessage.set(this.i18n.t('match.msg.noOtherDecksFound'));
    }
  }

  async selectBorrowOwner(owner: string): Promise<void> {
    this.borrowFromOwner.set(owner);
    this.deckPickerMessage.set('');
    this.deckPickerBusy.set(true);
    this.deckPickerCards.set({});

    const userId = this.mtg.playerUserIds()[owner];
    const playerId = this.mtg.playerIdFor(owner);
    const deckOwner: DeckOwner = userId ? { kind: 'user', userId } : { kind: 'player', playerId: playerId! };
    const options = await this.deckOptionsFor(deckOwner, owner);
    this.deckPickerOptions.set(options);
    if (options.length === 0) {
      this.deckPickerMessage.set(this.i18n.t('match.msg.noOwnDecksImported'));
    }
    this.deckPickerBusy.set(false);
    await this.loadDeckPickerCommanders(options);
  }

  /**
   * Bracket-Abzeichen eines Eintrags in der Deck-Auswahl. Rein aus den gespeicherten Spalten -
   * für eine Auswahlliste die Kartenlisten aller Decks zu laden wäre nicht vertretbar.
   */
  deckPickerBracket(option: {
    format: string | null;
    bracket: number | null;
    bracketAuto: number | null;
  }): { level: number; source: 'manual' | 'auto' } | null {
    return storedDeckBracket(option);
  }

  backToBorrowOwners(): void {
    this.borrowFromOwner.set(null);
    this.deckPickerOptions.set([]);
    this.deckPickerMessage.set('');
    this.deckPickerCards.set({});
    this.resetDeckPickerFilters();
    this.presetDeckPickerBrackets();
  }

  /**
   * Decks eines Spielers für die Auswahl: die sichtbaren plus seine privaten. Private fremde Decks
   * kommen ohne Kartenliste (sql/private-decks-im-match-2026-10-15.sql) - auswählbar, aber nicht
   * einsehbar; nach dem ersten gespeicherten Match macht die Datenbank sie öffentlich.
   */
  private async deckOptionsFor(owner: DeckOwner, ownerName?: string) {
    const [decks, privat] = await Promise.all([
      this.deckService.loadDecksForOwner(owner),
      this.deckService.loadPrivateMatchDecks(owner),
    ]);
    const options: ReturnType<typeof this.deckPickerOptions>[number][] = decks.map((d) => ({
      deckId: d.id,
      deckName: d.name,
      isPrecon: d.isPrecon,
      ownerName,
      createdAt: d.createdAt,
      preconReleaseYear: d.preconReleaseYear,
      format: d.format,
      bracket: d.bracket,
      bracketAuto: d.bracketAuto,
    }));
    const bekannt = new Set(options.map((o) => o.deckId));
    for (const d of privat) {
      if (bekannt.has(d.id)) continue;
      options.push({
        deckId: d.id,
        deckName: d.name,
        isPrecon: d.isPrecon,
        ownerName,
        commanderName: d.commanders[0]?.name,
        commanderImageUrl: d.commanders[0]?.imageUrl ?? null,
        privateCommanders: d.commanders.map((c) => c.name),
        createdAt: d.createdAt,
        preconReleaseYear: d.preconReleaseYear,
        format: d.format,
        bracket: d.bracket,
        bracketAuto: d.bracketAuto,
      });
    }
    return options;
  }

  /** Lädt den hinterlegten Commander je Deck (inkl. individuell gewähltem Artwork) und lädt fehlende Bilder per Scryfall nach, damit die Deck-Auswahl Vorschaubilder statt nur Namen zeigt. */
  private async loadDeckPickerCommanders(
    options: { deckId: string; deckName: string; isPrecon: boolean; ownerName?: string }[]
  ): Promise<void> {
    if (options.length === 0) return;

    const ids = options.map((o) => o.deckId);
    void Promise.all([this.deckService.getColorIdentities(ids), this.variants.groupsFor(ids)]).then(
      ([identities, groups]) => {
        // Inzwischen eine andere Person/ein anderer Dialog - nicht in fremde Optionen schreiben.
        if (!this.deckPickerOptions().some((o) => o.deckId === ids[0])) return;
        this.deckPickerIdentities.set(identities);
        this.deckPickerVariantGroups.set(groups);
      },
    );

    const stored = await this.deckService.getStoredCommanders(ids);
    this.deckPickerOptions.update((current) =>
      current.map((o) => {
        const commander = stored.get(o.deckId);
        return commander ? { ...o, commanderName: commander.name, commanderImageUrl: commander.imageUrl } : o;
      })
    );

    // Anders als früher NICHT mehr auf "ohne bereits hinterlegtes Artwork" gefiltert - das
    // DB-Feld deck_cards.image_url speichert nie eine Rückseite, die kommt für Doppelkarten immer
    // erst aus dieser Namenssuche, auch wenn die Vorderseite schon aus der DB bekannt ist.
    const missing = [
      ...new Set(
        this.deckPickerOptions()
          .filter((o) => o.commanderName)
          .map((o) => o.commanderName!)
      ),
    ];
    if (missing.length === 0) return;

    const found = await this.cardData.findCardsBulk(missing);
    this.deckPickerCards.update((current) => {
      const next = { ...current };
      for (const name of missing) {
        next[name.toLowerCase()] = found.get(name.toLowerCase()) ?? null;
      }
      return next;
    });
  }

  /** Vorschaubild für eine Deck-Option - individuell gewähltes Artwork hat Vorrang vor dem generischen Scryfall-Bild zum Commander-Namen. */
  deckPickerThumb(option: { commanderName?: string; commanderImageUrl?: string | null }): string | null {
    if (option.commanderImageUrl) return option.commanderImageUrl;
    if (!option.commanderName) return null;
    return this.deckPickerCards()[option.commanderName.toLowerCase()]?.imageUrl ?? null;
  }

  /** Rückseite bei Doppelkarten - kommt immer aus der Namenssuche, nie aus einem im Deck hinterlegten Bild (das speichert nie eine Rückseite). */
  deckPickerBackImage(option: { commanderName?: string }): string | null {
    if (!option.commanderName) return null;
    return this.deckPickerCards()[option.commanderName.toLowerCase()]?.backImageUrl ?? null;
  }

  closeDeckPicker(): void {
    this.deckPickerTarget.set(null);
    this.deckPickerHistoryMode.set(false);
    this.deckPickerOptions.set([]);
    this.deckPickerMessage.set('');
    this.deckPickerCards.set({});
    this.deckPickerBorrowMode.set(false);
    this.borrowFromOwner.set(null);
    this.borrowOwnerOptions.set([]);
    this.resetDeckPickerFilters();
  }

  async selectDeck(deckId: string): Promise<void> {
    const playerName = this.deckPickerTarget();
    if (!playerName) return;

    const cards = await this.deckService.loadDeckCards(deckId);
    let commanders = cards.filter((c) => c.isCommander).map((c) => c.cardName);
    // Fremdes privates Deck: Karten nicht lesbar, die Commander kamen mit der Auswahl.
    if (commanders.length === 0) {
      commanders = this.deckPickerOptions().find((o) => o.deckId === deckId)?.privateCommanders ?? [];
    }

    if (commanders.length === 0) {
      this.deckPickerMessage.set(this.i18n.t('match.msg.noCommanderInDeck'));
      return;
    }

    if (this.deckPickerHistoryMode()) {
      this.commanderDraft.update((draft) => ({
        ...draft,
        [playerName]: {
          commander: commanders[0],
          partnerCommander: commanders[1] ?? null,
          deckId,
        },
      }));
    } else {
      this.session.assignDeck(playerName, deckId, commanders[0], commanders[1]);
    }
    this.closeDeckPicker();
  }

  setPlayerTeam(playerName: string, team: string): void {
    this.session.setPlayerTeam(playerName, team);
  }

  toggleArchenemy(playerName: string): void {
    this.session.toggleArchenemy(playerName);
  }

  // --- Cubes ---

  async addNewCube(): Promise<void> {
    const name = this.newCubeName().trim();
    if (!name) return;
    const created = await this.mtg.addCube(name, this.newCubeIsCommander());
    if (created) {
      this.session.selectedCubeId.set(created.id);
      this.newCubeName.set('');
      this.newCubeIsCommander.set(false);
      this.successMessage.set(this.i18n.t('match.msg.cubeAdded'));
      setTimeout(() => this.successMessage.set(''), 2000);
    } else {
      this.errorMessage.set(this.i18n.t('match.msg.cubeAddFailed'));
      setTimeout(() => this.errorMessage.set(''), 2500);
    }
  }
  /** Gruppen-Cubes ohne Verknüpfung (oder deren Builder-Cube nicht mehr sichtbar ist). */
  readonly plainCubes = computed(() => {
    const lists = new Set(this.mtg.groupCubeLists().map((l) => l.id));
    return this.mtg.cubes().filter((c) => !c.cubeListId || !lists.has(c.cubeListId));
  });

  /** Wert der Cube-Auswahl: verknüpfte Cubes erscheinen als ihr Builder-Cube ("list:<id>"). */
  readonly cubeSelectValue = computed(() => {
    const id = this.session.selectedCubeId();
    const cube = this.mtg.cubes().find((c) => c.id === id);
    if (!cube) return '';
    const listed = cube.cubeListId && this.mtg.groupCubeLists().some((l) => l.id === cube.cubeListId);
    return listed ? `list:${cube.cubeListId}` : cube.id;
  });

  cubeListLabel(list: GroupCubeList): string {
    return this.i18n.t(list.ownerName ? 'match.cubeListBy' : 'match.cubeListCards', {
      name: list.name,
      owner: list.ownerName ?? '',
      count: list.cardCount,
    });
  }

  async selectCube(value: string): Promise<void> {
    if (!value.startsWith('list:')) {
      this.session.selectedCubeId.set(value || null);
      return;
    }
    const cube = await this.mtg.cubeForList(value.slice(5));
    if (cube) {
      this.session.selectedCubeId.set(cube.id);
    } else {
      this.errorMessage.set(this.i18n.t('match.msg.cubeAddFailed'));
      setTimeout(() => this.errorMessage.set(''), 2500);
    }
  }

  /** Alten Gruppen-Cube mit einem Builder-Cube verknüpfen - seine Partien zählen dann dafür. */
  async linkCube(cube: Cube, listId: string): Promise<void> {
    const list = this.mtg.groupCubeLists().find((l) => l.id === listId);
    if (!list) return;
    this.linkDraft.set({ [cube.id]: listId });
    try {
      await this.confirmLink(cube, list);
    } finally {
      // Auswahlfeld zurück auf den Platzhalter.
      this.linkDraft.set({});
    }
  }

  readonly linkDraft = signal<Partial<Record<string, string>>>({});

  private async confirmLink(cube: Cube, list: GroupCubeList): Promise<void> {
    const listId = list.id;
    const count = this.mtg.history().filter((m) => m.cube?.id === cube.id).length;
    const ok = await this.dialog.confirm(
      this.i18n.t('match.msg.confirmLinkCube', { old: cube.name, name: list.name, count }),
    );
    if (!ok) return;
    const linked = await this.mtg.linkCube(cube.id, listId);
    if (linked) {
      const target = this.mtg.cubes().find((c) => c.cubeListId === listId);
      if (this.session.selectedCubeId() === cube.id && target) this.session.selectedCubeId.set(target.id);
      this.successMessage.set(this.i18n.t('match.msg.cubeLinked'));
      setTimeout(() => this.successMessage.set(''), 2000);
    } else {
      this.errorMessage.set(this.i18n.t('match.msg.cubeLinkFailed'));
      setTimeout(() => this.errorMessage.set(''), 2500);
    }
  }

  async deleteCube(id: string, name: string): Promise<void> {
    if (await this.dialog.confirm(this.i18n.t('match.msg.confirmDeleteCube', { name }))) {
      if (this.session.selectedCubeId() === id) {
        this.session.selectedCubeId.set(null);
      }
      await this.mtg.deleteCube(id);
    }
  }
  // --- Verlauf ---

  /**
   * Ab Desktop-Breite steht der Verlauf als eigene Spalte neben dem neuen Match (match-tab.scss) -
   * dort von Anfang an aufgeklappt, sonst bliebe die Spalte bis auf einen Knopf leer. Schwelle aus
   * --bp-lg wie in den Styles.
   */
  readonly historyExpanded = signal(
    typeof window !== 'undefined' &&
      window.matchMedia(
        `(min-width: ${parseInt(getComputedStyle(document.documentElement).getPropertyValue('--bp-lg'), 10) || 1000}px)`,
      ).matches,
  );
  readonly historyPage = signal(0);
  readonly historyPageSize = 10;

  /** Partien im Verlauf; was vor dem Live-Tracking lag, lädt MtgService gar nicht erst. */
  readonly visibleHistory = computed(() => {
    if (this.session.friendMode()) {
      return this.mtg.friendHistory();
    }
    // R2 (stats-access.ts): eigene Partien immer, fremde aus gesperrten Jahren/Modi nur, wenn der
    // Admin den Verlauf geöffnet hat bzw. man gesperrte Jahre sehen darf.
    return this.statsAccess.forHistory(this.mtg.history());
  });

  /**
   * Fasst die 2-3 Einzelspiele eines BO3-Turniertisches zu einer Karte zusammen (aufklappbar, siehe
   * expandedGroupId) - sonst müsste man beim Nachtragen/Korrigieren eines Endstands durch 3 einzelne
   * Verlaufseinträge klicken. Pod-Tische (nur ein Spiel) und normale Spiele bleiben einzelne Einträge.
   */
  readonly historyRows = computed<HistoryRow[]>(() => {
    const matches = this.visibleHistory();
    const seen = new Set<string>();
    const rows: HistoryRow[] = [];

    for (const m of matches) {
      if (m.tournamentMatchId && m.players.length === 2) {
        if (seen.has(m.tournamentMatchId)) continue;
        seen.add(m.tournamentMatchId);

        const games = matches
          .filter((g) => g.tournamentMatchId === m.tournamentMatchId)
          .sort((a, b) => (a.tournamentGameNumber ?? 0) - (b.tournamentGameNumber ?? 0));

        if (games.length > 1) {
          const [p1, p2] = m.players.map((p) => p.name);
          rows.push({
            kind: 'group',
            tournamentMatchId: m.tournamentMatchId,
            date: m.date,
            mode: m.mode,
            format: m.format,
            players: [p1, p2],
            scores: [games.filter((g) => g.winner === p1).length, games.filter((g) => g.winner === p2).length],
            games,
          });
          continue;
        }
      }
      rows.push({ kind: 'single', match: m });
    }

    return rows;
  });

  readonly expandedGroupId = signal<string | null>(null);

  toggleGroup(tournamentMatchId: string): void {
    this.expandedGroupId.update((id) => (id === tournamentMatchId ? null : tournamentMatchId));
  }

  /** Gegen eine Seitenzahl, die nach dem Löschen eines Matches hinter dem Ende liegt. */
  readonly effectiveHistoryPage = computed(() =>
    Math.min(this.historyPage(), Math.max(0, Math.ceil(this.historyRows().length / this.historyPageSize) - 1))
  );

  readonly pagedHistory = computed(() => {
    const start = this.effectiveHistoryPage() * this.historyPageSize;
    return this.historyRows().slice(start, start + this.historyPageSize);
  });

  // --- Commander-Vorschaubilder im Verlauf ---
  //
  // Dieselben zwei Quellen und dieselbe Rangfolge wie im Deck-Picker darüber und in der
  // Profil-Historie: erst das im Deck hinterlegte Artwork (deck_cards.image_url), damit das Bild
  // zu dem in der Deck-Ansicht passt, dann die Namenssuche, die auch Commander ohne hinterlegtes
  // Deck abdeckt. Geladen wird nur, was auf der gerade sichtbaren Seite steht.

  /** Alle Spiele der aktuellen Verlaufsseite - eine BO3-Karte bringt ihre Einzelspiele mit. */
  private readonly pagedMatches = computed(() =>
    this.pagedHistory().flatMap((row) => (row.kind === 'group' ? row.games : [row.match]))
  );

  private readonly historyCommanderCards = signal<Record<string, ScryfallCard | null>>({});
  private readonly historyStoredCommanders = signal<Map<string, { name: string; imageUrl: string | null }>>(
    new Map()
  );
  /** Bereits abgefragte Deck-IDs - ein Deck ohne hinterlegten Commander steht in keiner Antwort und würde sonst bei jedem Lauf erneut abgefragt. */
  private readonly requestedHistoryDeckIds = new Set<string>();

  constructor() {
    effect(() => {
      const names = new Set<string>();
      for (const match of this.pagedMatches()) {
        for (const p of match.players) {
          if (p.commander) names.add(p.commander);
          if (p.partnerCommander) names.add(p.partnerCommander);
        }
      }
      const cache = this.historyCommanderCards();
      const missing = [...names].filter((n) => !(n.toLowerCase() in cache));
      if (missing.length === 0) return;

      void this.cardData.findCardsBulk(missing).then((found) => {
        this.historyCommanderCards.update((current) => {
          const next = { ...current };
          for (const name of missing) {
            next[name.toLowerCase()] = found.get(name.toLowerCase()) ?? null;
          }
          return next;
        });
      });
    });

    effect(() => {
      const missing: string[] = [];
      for (const match of this.pagedMatches()) {
        for (const p of match.players) {
          if (p.deckId && !this.requestedHistoryDeckIds.has(p.deckId)) missing.push(p.deckId);
        }
      }
      if (missing.length === 0) return;
      for (const id of missing) this.requestedHistoryDeckIds.add(id);

      void this.deckService.getStoredCommanders(missing).then((found) => {
        if (found.size === 0) return;
        this.historyStoredCommanders.update((current) => new Map([...current, ...found]));
      });
    });
  }

  /** Vorderseite des Commander-Bilds einer Verlaufs-Kachel, oder null, solange (oder falls) es keines gibt. */
  historyThumb(player: MatchPlayer): string | null {
    const stored = player.deckId ? this.historyStoredCommanders().get(player.deckId) : undefined;
    if (stored?.imageUrl) return stored.imageUrl;
    if (!player.commander) return null;
    return this.historyCommanderCards()[player.commander.toLowerCase()]?.imageUrl ?? null;
  }

  /** Rückseite bei Doppelkarten - kommt immer aus der Namenssuche, nie aus einem im Deck hinterlegten Bild (das speichert nie eine Rückseite). */
  historyThumbBack(player: MatchPlayer): string | null {
    if (!player.commander) return null;
    return this.historyCommanderCards()[player.commander.toLowerCase()]?.backImageUrl ?? null;
  }

  /**
   * Klick auf eine Verlaufs-Kachel mit hinterlegtem Deck: öffnet die Deck-Detailansicht wie aus der
   * Deck-Liste heraus. Fremde und geliehene Decks schaltet die Detailansicht selbst
   * schreibgeschützt (DeckViewerState.canEditViewingDeck).
   */
  async openPlayerDeck(deckId: string): Promise<void> {
    const deck = await this.deckService.getDeckById(deckId);
    if (deck) await this.deckViewer.open(deck);
  }

  /**
   * Sieger-Kennzeichnung im Verlauf. Über isPlayerWinner statt über einen Namensvergleich im
   * Template: bei Two-Headed Giant steht im Feld winner der Team-Name, ein Vergleich mit dem
   * Spielernamen traf dort also nie zu und die Runde sah im Verlauf unentschieden aus.
   */
  isWinner(match: Match, player: MatchPlayer): boolean {
    return isPlayerWinner(match.mode, match.winner, player.name, player.team, player.isArchenemy);
  }

  /**
   * Spieldauer aus Tracker-Start und Speicherzeitpunkt (sql/partie-verlauf-2026-10-04.sql), oder
   * null bei Partien ohne Startzeit. Unter einer Minute wird nichts gezeigt - das ist ein
   * Fehlstart oder ein Test, keine Partie.
   */
  matchDuration(match: Match): string | null {
    if (!match.startedAt) return null;
    const minutes = Math.round((new Date(match.date).getTime() - new Date(match.startedAt).getTime()) / 60_000);
    if (!Number.isFinite(minutes) || minutes < 1) return null;
    if (minutes < 60) return this.i18n.t('match.durationMinutes', { min: minutes });
    return this.i18n.t('match.durationHours', { h: Math.floor(minutes / 60), min: minutes % 60 });
  }

  /**
   * Zweite Zeile einer Verlaufszeile: Rolle, Team und Commander. Stand vorher als "– Archenemy
   * – Kommandeur" hinter dem Namen in derselben Zeile und schob sie auf dem Handy über den Rand.
   */
  playerSubline(match: Match, player: MatchPlayer): string {
    const parts: string[] = [];
    if (match.mode === 'Archenemy' && player.isArchenemy) parts.push('Archenemy');
    // player.team ist bereits 'Team 2' (TEAM_OPTIONS), kein weiteres 'Team ' davor.
    if (match.mode === 'Two-Headed Giant' && player.team) parts.push(player.team);
    if (player.commander) {
      parts.push(
        player.partnerCommander ? `${player.commander} + ${player.partnerCommander}` : player.commander
      );
    }
    return parts.join(' · ');
  }

  /** Findet zu einer Account-User-ID/players.id den Spielernamen in der aktuellen Gruppe (für "ausgeliehen von X" im Verlauf). */
  deckOwnerName(ownerId: string | undefined, ownerPlayerId?: string): string | null {
    return this.mtg.deckOwnerName(ownerId, ownerPlayerId);
  }

  /** true, wenn das im Verlauf gezeigte Deck nicht der spielenden Person selbst gehört (also geliehen wurde). */
  isBorrowedDeck(player: { name: string; deckOwnerId?: string; deckOwnerPlayerId?: string }): boolean {
    if (player.deckOwnerPlayerId) return this.mtg.playerIdFor(player.name) !== player.deckOwnerPlayerId;
    if (!player.deckOwnerId) return false;
    return this.mtg.playerUserIds()[player.name] !== player.deckOwnerId;
  }

  toggleHistory(): void {
    this.historyExpanded.update((v) => !v);
  }

  async deleteMatch(id: string): Promise<void> {
    if (await this.dialog.confirm(this.i18n.t('match.msg.confirmDeleteMatch'))) {
      await this.mtg.deleteMatch(id);
    }
  }

  // --- Ergebnis nachträglich bearbeiten (Sieger + Platzierung zusammen in einem Panel) ---

  readonly editingResultMatchId = signal<string | null>(null);
  readonly placementDraft = signal<Record<string, number | null>>({});

  startEditResult(match: Match): void {
    if (this.editingResultMatchId() === match.id) {
      this.editingResultMatchId.set(null);
      return;
    }
    this.placementDraft.set(Object.fromEntries(match.players.map((p) => [p.name, p.placement ?? null])));
    this.commanderDraft.set(
      Object.fromEntries(
        match.players.map((p) => [
          p.name,
          { commander: p.commander ?? null, partnerCommander: p.partnerCommander ?? null, deckId: p.deckId },
        ])
      )
    );
    this.cubeEditDraft.set(match.cube?.id ?? null);
    this.editingResultMatchId.set(match.id);
  }

  closeEditResult(): void {
    this.editingResultMatchId.set(null);
    this.closeCommanderEdit();
  }

  // --- Commander nachträglich eintragen/ändern (Teil des Ergebnis-Bearbeiten-Panels) ---

  readonly commanderDraft = signal<
    Record<string, { commander: string | null; partnerCommander: string | null; deckId?: string }>
  >({});
  readonly commanderEditTarget = signal<{ player: string; slot: 'commander' | 'partner' } | null>(null);
  readonly commanderEditQuery = signal('');
  readonly commanderEditSuggestions = signal<string[]>([]);
  private readonly commanderEditSuggestionsFor = signal<string | null>(null);
  private commanderEditTimer: ReturnType<typeof setTimeout> | null = null;

  openCommanderEdit(playerName: string, slot: 'commander' | 'partner' = 'commander'): void {
    this.commanderEditTarget.set({ player: playerName, slot });
    this.commanderEditQuery.set('');
    this.commanderEditSuggestions.set([]);
  }

  closeCommanderEdit(): void {
    this.commanderEditTarget.set(null);
    this.commanderEditQuery.set('');
    this.commanderEditSuggestions.set([]);
  }

  onCommanderEditSearchInput(value: string): void {
    this.commanderEditQuery.set(value);
    if (this.commanderEditTimer) clearTimeout(this.commanderEditTimer);
    this.commanderEditTimer = setTimeout(async () => {
      this.commanderEditSuggestions.set(await this.scryfall.autocomplete(value));
      this.commanderEditSuggestionsFor.set(value);
    }, 250);
  }

  assignCommanderEditResult(cardName: string): void {
    const target = this.commanderEditTarget();
    if (!target) return;
    this.commanderDraft.update((draft) => ({
      ...draft,
      [target.player]: {
        commander: draft[target.player]?.commander ?? null,
        partnerCommander: draft[target.player]?.partnerCommander ?? null,
        // Freitext-Commander-Suche ist nicht mehr an ein konkret gewähltes Deck gebunden - eine
        // evtl. per Deck-Picker gesetzte deckId wird verworfen, damit beim Speichern wieder die
        // automatische Namens-Zuordnung greift (siehe MtgService.setCommanders).
        [target.slot === 'partner' ? 'partnerCommander' : 'commander']: cardName,
      },
    }));
    this.closeCommanderEdit();
  }

  clearCommanderDraft(playerName: string): void {
    this.commanderDraft.update((draft) => ({
      ...draft,
      [playerName]: { commander: null, partnerCommander: draft[playerName]?.partnerCommander ?? null },
    }));
  }

  clearPartnerCommanderDraft(playerName: string): void {
    this.commanderDraft.update((draft) => ({
      ...draft,
      [playerName]: { commander: draft[playerName]?.commander ?? null, partnerCommander: null },
    }));
  }

  async saveCommanders(match: Match): Promise<void> {
    const draft = this.commanderDraft();
    await this.mtg.setCommanders(
      match.id,
      match.players.map((p) => ({
        name: p.name,
        commander: draft[p.name]?.commander ?? null,
        partnerCommander: draft[p.name]?.partnerCommander ?? null,
        deckId: draft[p.name]?.deckId,
      }))
    );
    this.closeCommanderEdit();
  }

  // --- Cube nachträglich ändern (Teil des Ergebnis-Bearbeiten-Panels, nur bei Cube-Spielen) ---

  readonly cubeEditDraft = signal<string | null>(null);

  setCubeEditDraft(cubeId: string): void {
    this.cubeEditDraft.set(cubeId);
  }

  /** Wert der Auswahl im Bearbeiten-Panel, verknüpfte Cubes als ihr Builder-Cube. */
  readonly cubeEditValue = computed(() => {
    const draft = this.cubeEditDraft();
    if (!draft || draft.startsWith('list:')) return draft ?? '';
    const cube = this.mtg.cubes().find((c) => c.id === draft);
    const listed =
      cube?.cubeListId && this.mtg.groupCubeLists().some((l) => l.id === cube.cubeListId);
    return listed ? `list:${cube!.cubeListId}` : draft;
  });

  async saveCube(match: Match): Promise<void> {
    const draft = this.cubeEditDraft();
    if (!draft) return;
    const cubeId = draft.startsWith('list:')
      ? (await this.mtg.cubeForList(draft.slice(5)))?.id
      : draft;
    if (!cubeId) {
      this.errorMessage.set(this.i18n.t('match.msg.cubeAddFailed'));
      setTimeout(() => this.errorMessage.set(''), 2500);
      return;
    }
    await this.mtg.updateMatchCube(match.id, cubeId);
  }

  /**
   * Ändert den Sieger eines Matches im Verlauf - bei einem Turnier-Spiel wird zusätzlich der
   * zugehörige Tisch neu berechnet (Spielstand/Tisch-Sieger), sonst würde eine Korrektur hier nur
   * die normale Statistik ändern, aber nicht die Turnier-Ansicht - siehe TournamentService.
   */
  async setMatchWinner(id: string, winner: string): Promise<void> {
    const match = this.mtg.history().find((m) => m.id === id);
    await this.mtg.updateMatchWinner(id, winner);

    if (match?.tournamentMatchId) {
      if (match.players.length === 2) {
        await this.tournament.correctGameWinner(match.tournamentMatchId, id, winner);
      } else {
        const winnerPlayerId = this.mtg.playerIdFor(winner);
        if (winnerPlayerId) await this.tournament.correctWinner(match.tournamentMatchId, winnerPlayerId);
      }
    }
  }

  setPlacementDraft(name: string, value: string): void {
    this.placementDraft.update((d) => ({ ...d, [name]: value === '' ? null : Number(value) }));
  }

  async savePlacements(match: Match): Promise<void> {
    const draft = this.placementDraft();
    await this.mtg.setPlacements(
      match.id,
      match.players.map((p) => ({ name: p.name, placement: draft[p.name] ?? null }))
    );
    this.editingResultMatchId.set(null);
  }
  /** Mögliche Gewinner-Optionen für ein Match, abhängig vom Spielmodus. */
  /** Seriensieger lesbar: bei 2HG steht dort der Team-Schlüssel. */
  seriesWinnerLabel(key: string): string {
    const last = this.mtg.history()[0] ?? this.mtg.friendHistory()[0];
    return key.startsWith('Team ') && last ? teamMemberLabel(last.players, key) || key : key;
  }

  // --- Lebenspunkte-Kurve einer gespeicherten Partie (einzeln nachgeladen) ---

  readonly lifeCurveFor = signal<string | null>(null);
  readonly lifeCurve = signal<LifeLog | null>(null);
  readonly lifeCurveLoading = signal(false);

  async toggleLifeCurve(matchId: string): Promise<void> {
    if (this.lifeCurveFor() === matchId) {
      this.lifeCurveFor.set(null);
      return;
    }
    this.lifeCurveFor.set(matchId);
    this.lifeCurve.set(null);
    this.lifeCurveLoading.set(true);
    const log = await this.mtg.loadLifeLog(matchId);
    if (this.lifeCurveFor() !== matchId) return;
    this.lifeCurve.set(log);
    this.lifeCurveLoading.set(false);
  }

  /** Bei 2HG stehen im Verlauf Team-Schlüssel - als "Anna & Ben" anzeigen. */
  teamLabels(match: Match): Record<string, string> {
    const teams = [...new Set(match.players.map((p) => p.team).filter((t): t is NonNullable<typeof t> => !!t))];
    return Object.fromEntries(teams.map((t) => [t, teamMemberLabel(match.players, t)]));
  }

  // --- Partie nachtragen (ohne Tracker gespielt) ---

  readonly backfillOpen = signal(false);
  /** Wert des datetime-local-Felds ("2026-10-04T20:15"), Ortszeit. */
  readonly backfillDate = signal('');
  readonly backfillStarter = signal<string | null>(null);

  readonly backfillWinnerOptions = computed(() =>
    this.winnerOptions({
      mode: this.session.mode(),
      players: this.session.selectedPlayers(),
    } as Match),
  );

  openBackfill(): void {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    this.backfillDate.set(now.toISOString().slice(0, 16));
    this.backfillStarter.set(null);
    this.session.winner.set(null);
    this.backfillOpen.set(true);
  }

  closeBackfill(): void {
    this.session.winner.set(null);
    this.backfillOpen.set(false);
  }

  async saveBackfill(): Promise<void> {
    const date = new Date(this.backfillDate());
    if (Number.isNaN(date.getTime())) return;
    if (date.getTime() > Date.now() + 60_000) {
      await this.dialog.alert(this.i18n.t('match.backfillFuture'));
      return;
    }
    // Ältere Partien zählen nirgends (countsAsLive()) - sie verschwänden nach dem Speichern.
    if (date < LIVE_TRACKING_START_DATE) {
      await this.dialog.alert(
        this.i18n.t('match.backfillTooOld', {
          date: LIVE_TRACKING_START_DATE.toLocaleDateString(this.i18n.lang()),
        }),
      );
      return;
    }
    const ok = await this.session.saveBackfill(date, this.backfillStarter());
    if (!ok) return;
    this.backfillOpen.set(false);
    this.successMessage.set(this.i18n.t('match.backfillSaved'));
    setTimeout(() => this.successMessage.set(''), 2500);
  }

  winnerOptions(match: Match): { value: string; label: string }[] {
    const options: { value: string; label: string }[] = [];

    if (match.mode === 'Two-Headed Giant') {
      const teams = [...new Set(match.players.filter((p) => p.team).map((p) => p.team as string))];
      options.push(...teams.map((t) => ({ value: t, label: teamMemberLabel(match.players, t) })));
    } else if (match.mode === 'Archenemy') {
      const archenemy = match.players.find((p) => p.isArchenemy);
      if (archenemy) {
        options.push({
          value: archenemy.name,
          label: `${archenemy.name}${this.i18n.t('match.archenemySuffix')}`,
        });
      }
      options.push({ value: ARCHENEMY_OTHERS, label: this.i18n.t('match.theOthers') });
    } else {
      options.push(...match.players.map((p) => ({ value: p.name, label: p.name })));
    }

    options.push({ value: DRAW, label: this.i18n.t('match.draw') });
    return options;
  }
}

type DeckPickerOption = ReturnType<MatchTab['deckPickerOptions']>[number];

/** Eine Zeile der Deck-Auswahl - ein Deck oder mehrere verknüpfte Varianten (siehe deckPickerRows). */
interface DeckPickerRow {
  key: string;
  variants: DeckPickerOption[];
  selected: DeckPickerOption;
}
