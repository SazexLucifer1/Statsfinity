import { Component, inject } from '@angular/core';
import { I18nService } from '../i18n.service';
import { LegalPageService } from '../legal-page.service';
import { APP_COMMIT, APP_VERSION } from '../version';

@Component({
  selector: 'app-legal-footer',
  imports: [],
  templateUrl: './legal-footer.html',
  styleUrl: './legal-footer.scss',
})
export class LegalFooter {
  readonly i18n = inject(I18nService);
  readonly legal = inject(LegalPageService);

  /** Bei jedem Build erzeugt (scripts/generate-version.js) - zeigt, ob ein Deploy angekommen ist. */
  readonly appVersion = APP_VERSION;
  readonly appCommit = APP_COMMIT;
}
