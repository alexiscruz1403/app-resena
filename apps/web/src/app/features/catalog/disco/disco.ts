import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import type { Disco as DatosDisco, Pista } from '@vynlist/shared';
import { AvisoSpotify, ErrorCarga, NoExiste } from '../../../shared/avisos';
import { EsqueletoDetalle } from '../../../shared/esqueleto';
import { CreditoSpotify, Reproductor } from '../../../shared/spotify';
import { Tapa } from '../../../shared/tapa';
import { duracion, NOMBRE_TIPO } from '../../../shared/texto';

@Component({
  selector: 'app-disco',
  imports: [
    AvisoSpotify,
    CreditoSpotify,
    ErrorCarga,
    EsqueletoDetalle,
    NoExiste,
    Reproductor,
    RouterLink,
    Tapa,
  ],
  templateUrl: './disco.html',
})
export class Disco {
  readonly id = input.required<string>();
  protected readonly disco = httpResource<DatosDisco>(
    () => `/api/recursos/disco/${encodeURIComponent(this.id())}`,
  );
  protected readonly noExiste = computed(() => [400, 404].includes(this.disco.statusCode() ?? 0));
  protected readonly duracion = duracion;

  protected readonly datos = computed(() => {
    if (!this.disco.hasValue()) return '';
    const { tipo, anio, generos } = this.disco.value();
    return [NOMBRE_TIPO[tipo], anio, ...generos].filter(Boolean).join(', ');
  });

  /** Songs by disc: the numbers start again in each one. */
  protected readonly partes = computed(() => {
    const partes = new Map<number, Pista[]>();
    if (this.disco.hasValue()) {
      for (const pista of this.disco.value().pistas) {
        partes.set(pista.disco, [...(partes.get(pista.disco) ?? []), pista]);
      }
    }
    return [...partes].map(([numero, pistas]) => ({ numero, pistas }));
  });

  constructor() {
    const title = inject(Title);
    effect(() => {
      if (this.disco.hasValue()) title.setTitle(`${this.disco.value().titulo} · Vynlist`);
    });
  }
}
