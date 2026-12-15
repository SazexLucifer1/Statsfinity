import { Component, inject } from '@angular/core';
import { GroupService } from '../../group.service';
import { I18nService } from '../../i18n.service';

/**
 * Auswahl der aktiven Gruppe als Aufklappliste (Wunsch des Users, 15.12.2026): im Match-Tab und im
 * Gruppen-Tab, damit man nicht erst die Gruppenliste aufsuchen muss. Erscheint nur bei mehr als
 * einer Gruppe - mit einer ist sie ohnehin gewählt. Die Wahl merkt sich GroupService.
 */
@Component({
  selector: 'app-group-select',
  templateUrl: './group-select.html',
  styleUrl: './group-select.scss',
})
export class GroupSelect {
  readonly groupService = inject(GroupService);
  readonly i18n = inject(I18nService);

  choose(event: Event): void {
    this.groupService.switchGroup((event.target as HTMLSelectElement).value);
  }
}
