import { httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  viewChild,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import {
  type Artista as DatosArtista,
  type Discografia,
  DISCOS_POR_PAGINA,
  type TipoDisco,
} from '@vynlist/shared';
import { AvisoSpotify, ErrorCarga, NoExiste } from '../../../shared/avisos';
import { EsqueletoDetalle, EsqueletoFilas } from '../../../shared/esqueleto';
import { Icono } from '../../../shared/icono';
import { CreditoSpotify, Reproductor } from '../../../shared/spotify';
import { Tapa } from '../../../shared/tapa';
import { ficha } from '../../../shared/texto';

const FILTROS: { tipo: TipoDisco | undefined; nombre: string }[] = [
  { tipo: undefined, nombre: 'Todos' },
  { tipo: 'album', nombre: 'Álbumes' },
  { tipo: 'ep', nombre: 'EP' },
  { tipo: 'single', nombre: 'Sencillos' },
  { tipo: 'other', nombre: 'Otros' },
];

@Component({
  selector: 'app-artista',
  imports: [
    AvisoSpotify,
    CreditoSpotify,
    ErrorCarga,
    EsqueletoDetalle,
    EsqueletoFilas,
    Icono,
    NoExiste,
    Reproductor,
    RouterLink,
    Tapa,
  ],
  templateUrl: './artista.html',
})
export class Artista {
  readonly id = input.required<string>();
  /** The filter and the page are in the address, so going back keeps them. */
  readonly tipo = input<string>();
  readonly pagina = input<string>();

  protected readonly artista = httpResource<DatosArtista>(
    () => `/api/recursos/artista/${encodeURIComponent(this.id())}`,
  );
  protected readonly elegido = computed(
    () => FILTROS.find((filtro) => filtro.tipo === this.tipo())?.tipo,
  );
  protected readonly discos = httpResource<Discografia>(() => ({
    url: `/api/artistas/${encodeURIComponent(this.id())}/discos`,
    params: {
      ...(this.elegido() && { tipo: this.elegido()! }),
      pagina: Math.max(1, Math.trunc(Number(this.pagina())) || 1),
    },
  }));

  /** The page before stays while the next one loads, or if it fails. */
  protected readonly lista = linkedSignal<
    { id: string; datos: Discografia | undefined },
    { id: string; datos: Discografia | undefined }
  >({
    source: () => ({
      id: this.id(),
      datos: this.discos.hasValue() ? this.discos.value() : undefined,
    }),
    computation: (nueva, previa) =>
      nueva.datos || previa?.value.id !== nueva.id ? nueva : previa.value,
  });

  protected readonly noExiste = computed(() => [400, 404].includes(this.artista.statusCode() ?? 0));
  protected readonly filtros = computed(() => {
    const cantidades = this.lista().datos?.cantidades;
    return FILTROS.map(({ tipo, nombre }) => ({
      tipo,
      nombre,
      cantidad: cantidades?.[tipo ?? 'todos'] ?? 0,
    })).filter(({ tipo, cantidad }) => tipo !== 'other' || cantidad > 0);
  });
  protected readonly tramo = computed(() => {
    const datos = this.lista().datos;
    if (!datos) return '';
    const inicio = (datos.pagina - 1) * DISCOS_POR_PAGINA;
    return `${inicio + 1} a ${inicio + datos.discos.length} de ${datos.total}`;
  });
  protected readonly ficha = ficha;

  private readonly titulo = viewChild<ElementRef<HTMLElement>>('discografia');
  readonly #router = inject(Router);

  constructor() {
    const title = inject(Title);
    effect(() => {
      if (this.artista.hasValue()) title.setTitle(`${this.artista.value().nombre} · Vynlist`);
    });
  }

  protected async ir(tipo: TipoDisco | undefined, pagina: number): Promise<void> {
    const cambiaPagina = tipo === this.elegido();
    await this.#router.navigate([], {
      queryParams: { tipo, pagina: pagina > 1 ? pagina : null },
    });
    // The new page starts at its title, not where the button was.
    if (cambiaPagina) this.titulo()?.nativeElement.focus();
  }
}
