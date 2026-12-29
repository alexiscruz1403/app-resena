import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-legal-links',
  imports: [RouterLink],
  host: { class: 'flex flex-wrap gap-x-5' },
  template: `<a class="link" routerLink="/terms">Términos de uso</a>
    <a class="link" routerLink="/privacy">Política de privacidad</a>`,
})
export class LegalLinks {}
