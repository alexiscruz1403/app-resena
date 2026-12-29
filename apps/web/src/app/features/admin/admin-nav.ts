import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Notices } from '../../core/notices';

@Component({
  selector: 'app-admin-nav',
  imports: [RouterLink, RouterLinkActive],
  template: `<nav class="flex flex-wrap gap-2" aria-label="Administración">
    @for (page of pages; track page.path) {
      <a
        class="btn"
        [routerLink]="page.path"
        routerLinkActive="btn-primary"
        ariaCurrentWhenActive="page"
        >{{ page.name }}
        @if (page.path === '/admin/reports' && notices().reports) {
          <span class="count-badge"
            >{{ notices().reports }}<span class="sr-only"> por revisar</span></span
          >
        }
      </a>
    }
  </nav>`,
})
export class AdminNav {
  protected readonly notices = inject(Notices).current;
  protected readonly pages = [
    { path: '/admin/reports', name: 'Denuncias' },
    { path: '/admin/platform', name: 'Registro' },
    { path: '/admin/resources', name: 'Recursos' },
  ];
}
