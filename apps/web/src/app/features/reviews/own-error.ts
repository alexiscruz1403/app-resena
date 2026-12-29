import { Component, output } from '@angular/core';

/** The page works without the own scores, so it only says they are missing. */
@Component({
  selector: 'app-own-error',
  template: `<div role="alert" class="panel">
    <p>No pudimos cargar tus puntajes.</p>
    <button type="button" class="btn" (click)="retry.emit()">Reintentar</button>
  </div>`,
})
export class OwnError {
  readonly retry = output();
}
