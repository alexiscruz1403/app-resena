import { Component, type ElementRef, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map, pairwise } from 'rxjs';
import { Estado } from './core/estado';
import { Icono, type NombreIcono } from './shared/icono';

@Component({
  selector: 'app-root',
  imports: [Icono, RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './app.html',
})
export class App {
  protected readonly estado = inject(Estado);
  protected readonly secciones: { ruta: string; nombre: string; icono: NombreIcono }[] = [
    { ruta: '/', nombre: 'Inicio', icono: 'inicio' },
    { ruta: '/buscar', nombre: 'Buscar', icono: 'buscar' },
  ];
  private readonly contenido = viewChild.required<ElementRef<HTMLElement>>('contenido');

  constructor() {
    // A screen reader starts reading the new page, not the link that was pressed.
    inject(Router)
      .events.pipe(
        filter((evento) => evento instanceof NavigationEnd),
        map((evento) => evento.urlAfterRedirects.split('?')[0]),
        pairwise(),
        filter(([antes, ahora]) => antes !== ahora),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.contenido().nativeElement.focus({ preventScroll: true }));
  }
}
