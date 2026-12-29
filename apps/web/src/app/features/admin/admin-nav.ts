import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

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
        >{{ page.name }}</a
      >
    }
  </nav>`,
})
export class AdminNav {
  protected readonly pages = [
    { path: '/admin/platform', name: 'Registro' },
    { path: '/admin/resources', name: 'Recursos' },
  ];
}
