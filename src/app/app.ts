import { AppearanceService } from './appearance.service';
import { Component, computed, effect, inject } from '@angular/core';
import { MatchTab } from './match-tab/match-tab';
import { StatsTab } from './stats-tab/stats-tab';
import { GlobalStats } from './global-stats/global-stats';
import { ProfileTab } from './profile-tab/profile-tab';
import { GroupTab } from './group-tab/group-tab';
import { IngameTracker } from './ingame-tracker/ingame-tracker';
import { DeckDetailView } from './deck-detail-view/deck-detail-view';
import { CollectionView } from './collection-view/collection-view';
import { CollectionService } from './collection.service';
import { CommanderIdeasService } from './commander-ideas.service';
import { YearQuizService } from './year-quiz.service';
import { CommanderIdeasView } from './commander-ideas-view/commander-ideas-view';
import { GroupAdminView } from './group-admin-view/group-admin-view';
import { YearQuizView } from './year-quiz-view/year-quiz-view';
import { YearQuizArchive } from './year-quiz-archive/year-quiz-archive';
import { YearQuizScreen } from './year-quiz-screen/year-quiz-screen';
import { CubeView } from './cube-view/cube-view';
import { CubeService } from './cube.service';
import { GoldfishTracker } from './goldfish-tracker/goldfish-tracker';
import { GoldfishService } from './goldfish.service';
import { DeckImportDialogs } from './deck-import-dialogs/deck-import-dialogs';
import { CustomCommanderDialog } from './custom-commander-dialog/custom-commander-dialog';
import { DeckPdfDialog } from './deck-pdf-dialog/deck-pdf-dialog';
import { ManualDeckLinkDialog } from './manual-deck-link-dialog/manual-deck-link-dialog';
import { CardPreviewDialog } from './card-preview-dialog/card-preview-dialog';
import { TutorialOverlay } from './tutorial-overlay/tutorial-overlay';
import { FeedbackDialog } from './feedback-dialog/feedback-dialog';
import { UsernamePrompt } from './username-prompt/username-prompt';
import { PlacementDialog } from './placement-dialog/placement-dialog';
import { TournamentPanel } from './tournament-panel/tournament-panel';
import { Dialog } from './dialog/dialog';
import { LegalFooter } from './legal-footer/legal-footer';
import { LegalPageView } from './legal-page-view/legal-page-view';
import { SearchTab } from './search-tab/search-tab';
import { LoginRequired } from './login-required/login-required';
import { Login } from './login/login';
import { ResetPassword } from './reset-password/reset-password';
import { GameSessionService } from './game-session.service';
import { ProfileService } from './profile.service';
import { AuthService } from './auth.service';
import { NavigationService, AppTab } from './navigation.service';
import { DeckViewerService } from './deck-viewer.service';
import { DeckImportService } from './deck-import.service';
import { DeckPdfService } from './deck-pdf.service';
import { LegalPageService } from './legal-page.service';
import { LEGAL_NOTICE_VERSION } from './legal-info';
import { DialogService } from './dialog.service';
import { DeckCommentInboxService } from './deck-comment-inbox.service';
import { FriendsService } from './friends.service';
import { I18nService } from './i18n.service';
import { FeedbackService } from './feedback.service';
import { TournamentService } from './tournament.service';
import { LoginOverlayService } from './login-overlay.service';
import { AppRecoveryService } from './app-recovery.service';
import { TutorialService } from './tutorial.service';
import { Icon, IconName } from './ui/icon/icon';
import { APP_VERSION, APP_COMMIT } from './version';

@Component({
  selector: 'app-root',
  imports: [
    MatchTab,
    StatsTab,
    ProfileTab,
    GroupTab,
    IngameTracker,
    DeckDetailView,
    CollectionView,
    CommanderIdeasView,
    GroupAdminView,
    YearQuizView,
    YearQuizArchive,
    YearQuizScreen,
    CubeView,
    GoldfishTracker,
    DeckImportDialogs,
    CustomCommanderDialog,
    DeckPdfDialog,
    ManualDeckLinkDialog,
    CardPreviewDialog,
    Login,
    ResetPassword,
    TutorialOverlay,
    FeedbackDialog,
    UsernamePrompt,
    PlacementDialog,
    TournamentPanel,
    Dialog,
    LegalFooter,
    LegalPageView,
    SearchTab,
    LoginRequired,
    GlobalStats,
    Icon,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  readonly auth = inject(AuthService);
  // Setzt beim Start die Darstellung der Kästen (dunkel/hell) am <html>.
  private readonly appearance = inject(AppearanceService);
  readonly profiles = inject(ProfileService);
  readonly session = inject(GameSessionService);
  readonly goldfish = inject(GoldfishService);
  readonly navigation = inject(NavigationService);
  readonly i18n = inject(I18nService);
  readonly feedback = inject(FeedbackService);
  readonly tutorial = inject(TutorialService);
  readonly tournament = inject(TournamentService);
  /** Nur für die @defer-Bedingungen in app.html (Dialoge erst laden, wenn sie aufgehen). */
  readonly deckImport = inject(DeckImportService);
  readonly deckPdf = inject(DeckPdfService);
  readonly legalPage = inject(LegalPageService);
  readonly loginOverlay = inject(LoginOverlayService);
  readonly deckViewer = inject(DeckViewerService);
  readonly collection = inject(CollectionService);
  readonly ideas = inject(CommanderIdeasService);
  readonly yearQuiz = inject(YearQuizService);
  readonly cubeService = inject(CubeService);
  /** Nur fuer das Abzeichen an der Profil-Schaltflaeche der Tab-Leiste (ungelesene Deck-Kommentare). */
  readonly inbox = inject(DeckCommentInboxService);
  private readonly friends = inject(FriendsService);
  readonly profileBadgeCount = computed(
    () =>
      this.inbox.unreadCount() + this.friends.incoming().length + this.feedback.replyUnreadCount(),
  );

  /** Nur injiziert, damit der Dienst überhaupt existiert: er hängt sich an den Tab-Wechsel und holt
   * die Ansicht zurück, falls nach dem Zurückkommen nichts mehr gerendert wird (weißer Bildschirm). */
  private readonly recovery = inject(AppRecoveryService);

  /** Bei jedem Build automatisch erzeugt (siehe scripts/generate-version.js) - Anzahl Commits als Versionsnummer + kurzer Commit-Hash, damit im Browser sofort sichtbar ist, ob ein Merge/Deploy schon angekommen ist. */
  readonly appVersion = APP_VERSION;
  readonly appCommit = APP_COMMIT;

  private readonly dialog = inject(DialogService);

  constructor() {
    this.prefetchTabs();
    effect(() => this.legalUpdateNotice(this.auth.currentUser()));
  }

  /**
   * Hinweis auf überarbeitete Rechtstexte (Wunsch des Users, 21.12.2026): Konten, die vor
   * LEGAL_NOTICE_VERSION angelegt wurden, haben Nutzungsbedingungen und Datenschutzerklärung in
   * dieser Fassung nie gesehen. Sie bekommen beim Anmelden einmal je Konto (auf allen Geräten
   * zusammen, ProfileService.claimNotice()) einen Dialog mit beiden Links. Neuere Konten haben sie
   * beim Registrieren bestätigt (login.html).
   */
  private legalUpdateNotice(user: { id: string; created_at?: string } | null): void {
    if (!user?.created_at || user.created_at.slice(0, 10) >= LEGAL_NOTICE_VERSION) return;
    const key = `statsfinity.legalNotice.${LEGAL_NOTICE_VERSION}.${user.id}`;
    void this.profiles.claimNotice(`legal-${LEGAL_NOTICE_VERSION}`, key).then((show) => {
      if (show) void this.showLegalUpdateNotice();
    });
  }

  /** Nach dem Lesen einer Seite kommt der Hinweis wieder, bis „Verstanden“ getippt ist. */
  private async showLegalUpdateNotice(): Promise<void> {
    for (;;) {
      const choice = await this.dialog.choose(this.i18n.t('legal.updateNotice'), [
        { key: 'terms', label: this.i18n.t('legal.nutzungsbedingungen') },
        { key: 'privacy', label: this.i18n.t('legal.datenschutz') },
        { key: 'ok', label: this.i18n.t('legal.updateNoticeOk'), variant: 'primary' },
      ]);
      if (choice === 'terms') await this.legalPage.openAndWait('nutzungsbedingungen');
      else if (choice === 'privacy') await this.legalPage.openAndWait('datenschutz');
      else return;
    }
  }

  /**
   * Die Tabs außer Match, die Deck-Ansicht und das Turnier liegen nicht mehr im Startpaket
   * (@defer in app.html, 16.12.2026 - alte Handys brauchten zum Start zu lange). Sobald die App
   * steht und der Browser Luft hat, werden sie im Hintergrund geholt, damit ein Tab-Wechsel nicht
   * erst auf das Netz wartet. Ein Fehler hier ist egal: dann lädt @defer beim Öffnen.
   */
  private prefetchTabs(): void {
    const load = () => {
      void Promise.all([
        import('./search-tab/search-tab'),
        import('./stats-tab/stats-tab'),
        import('./global-stats/global-stats'),
        import('./group-tab/group-tab'),
        import('./profile-tab/profile-tab'),
        import('./deck-detail-view/deck-detail-view'),
        import('./tournament-panel/tournament-panel'),
      ]).catch(() => undefined);
    };
    const idle = (
      window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }
    ).requestIdleCallback;
    setTimeout(() => (idle ? idle(load, { timeout: 4000 }) : load()), 2500);
  }

  /**
   * Der gerade sichtbare Tab für den Seitentitel auf dem Handy (app.html) - null, solange eine
   * eigene Seite (Deck, Sammlung, Cube, Turnier) darüber liegt; dann steht dort "Statsfinity".
   */
  readonly currentTab = computed(() => {
    if (
      this.deckViewer.state.viewingDeck() ||
      this.collection.view() ||
      this.cubeService.view() ||
      this.ideas.view() ||
      this.navigation.groupAdminGroupId() ||
      this.yearQuiz.view() ||
      this.yearQuiz.archiveId() ||
      this.tournament.panelExpanded()
    )
      return null;
    return this.tabs.find((t) => t.id === this.navigation.activeTab()) ?? null;
  });

  readonly tabs: { id: AppTab; labelKey: string; icon: IconName }[] = [
    { id: 'match', labelKey: 'nav.match', icon: 'swords' },
    { id: 'search', labelKey: 'nav.search', icon: 'search' },
    { id: 'stats', labelKey: 'nav.stats', icon: 'chart' },
    { id: 'group', labelKey: 'nav.group', icon: 'users' },
    { id: 'profile', labelKey: 'nav.profile', icon: 'user' },
  ];
}
