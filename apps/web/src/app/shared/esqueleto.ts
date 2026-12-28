import { Component, computed, input } from '@angular/core';

/** The shape of the rows while they load. */
@Component({
  selector: 'app-esqueleto-filas',
  host: { class: 'tras-200ms block', 'aria-hidden': 'true' },
  template: `@for (ancho of anchos(); track $index) {
    <div class="flex items-center gap-4 border-b border-linea py-2.5">
      <i class="hueso flex-none" [style.width.rem]="tapa()" [style.height.rem]="tapa()"></i>
      <span class="grid flex-1 gap-2">
        <i class="hueso h-4" [style.width.%]="ancho"></i>
        <i class="hueso h-3" [style.width.%]="ancho - 20"></i>
      </span>
    </div>
  }`,
})
export class EsqueletoFilas {
  readonly cantidad = input(5);
  readonly tapa = input(3.25);
  protected readonly anchos = computed(() =>
    Array.from({ length: this.cantidad() }, (_, i) => 62 - ((i * 7) % 25)),
  );
}

/** The shape of a detail while it loads. */
@Component({
  selector: 'app-esqueleto-detalle',
  imports: [EsqueletoFilas],
  template: `<div aria-busy="true">
    <h1 class="sr-only">{{ mensaje() }}</h1>
    <div class="bg-portada px-4 py-6 md:px-6 lg:px-9" aria-hidden="true">
      <div class="tras-200ms flex items-center gap-4">
        <i class="hueso size-26 flex-none md:size-36"></i>
        <div class="grid flex-1 gap-3">
          <i class="hueso h-7 w-3/5"></i>
          <i class="hueso h-4 w-2/5"></i>
        </div>
      </div>
    </div>
    <div class="px-4 py-8 md:px-6 lg:px-9"><app-esqueleto-filas /></div>
  </div>`,
})
export class EsqueletoDetalle {
  readonly mensaje = input.required<string>();
}
