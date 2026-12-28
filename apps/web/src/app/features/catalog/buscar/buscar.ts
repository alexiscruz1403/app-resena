import { HttpClient } from '@angular/common/http';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { agruparVersiones, type Busqueda, type TipoBusqueda } from '@vynlist/shared';
import type { Subscription } from 'rxjs';
import { AvisoSpotify, ErrorCarga } from '../../../shared/avisos';
import { EsqueletoFilas } from '../../../shared/esqueleto';
import { Icono } from '../../../shared/icono';
import { CreditoSpotify } from '../../../shared/spotify';
import { Tapa } from '../../../shared/tapa';
import { ficha, nombres } from '../../../shared/texto';

const TIPOS: { tipo: TipoBusqueda; nombre: string }[] = [
  { tipo: 'all', nombre: 'Todo' },
  { tipo: 'albums', nombre: 'Álbumes' },
  { tipo: 'singles', nombre: 'Sencillos' },
  { tipo: 'artists', nombre: 'Artistas' },
];
const ESPERA_MS = 350;
const LARGO_MAXIMO = 100;

@Component({
  selector: 'app-buscar',
  imports: [AvisoSpotify, CreditoSpotify, ErrorCarga, EsqueletoFilas, Icono, RouterLink, Tapa],
  templateUrl: './buscar.html',
})
export class Buscar {
  /** The search is in the address, so going back from a record keeps it. */
  readonly q = input<string>();
  readonly tipo = input<string>();
  readonly artista = input<string>();

  protected readonly tipos = TIPOS;
  protected readonly largoMaximo = LARGO_MAXIMO;
  protected readonly ficha = ficha;
  protected readonly nombres = nombres;
  protected readonly texto = signal('');
  protected readonly textoArtista = signal('');

  protected readonly consulta = computed(
    () => ({
      q: (this.q() ?? '').trim().slice(0, LARGO_MAXIMO),
      tipo: TIPOS.find(({ tipo }) => tipo === this.tipo())?.tipo ?? 'all',
      artista: (this.artista() ?? '').trim().slice(0, LARGO_MAXIMO),
    }),
    { equal: (a, b) => a.q === b.q && a.tipo === b.tipo && a.artista === b.artista },
  );

  protected readonly paginas = signal<Busqueda[]>([]);
  protected readonly cargando = signal(false);
  protected readonly fallo = signal(false);
  protected readonly ultima = computed(() => this.paginas().at(-1));
  protected readonly caido = computed(() => this.paginas().some((p) => p.spotify === 'down'));
  protected readonly artistas = computed(() => [
    ...new Map(this.paginas().flatMap((p) => p.artists.map((a) => [a.id, a]))).values(),
  ]);
  protected readonly grupos = computed(() =>
    agruparVersiones(this.paginas().flatMap((p) => p.releases)),
  );
  protected readonly cantidad = computed(() => this.artistas().length + this.grupos().length);
  protected readonly anuncio = computed(() => {
    if (this.cargando()) return 'Buscando';
    if (this.fallo() || !this.ultima()) return '';
    const n = this.cantidad();
    return n === 0 ? 'Sin resultados' : n === 1 ? '1 resultado' : `${n} resultados`;
  });

  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  #pedido: Subscription | undefined;
  #espera: ReturnType<typeof setTimeout> | undefined;
  /** What this page put in the address, to tell it from going back or forward. */
  #enviado: string | undefined;

  constructor() {
    effect(() => {
      const consulta = this.consulta();
      untracked(() => {
        // While the person types, the address is always a bit behind the field.
        if (JSON.stringify(consulta) !== this.#enviado) {
          this.texto.set(consulta.q);
          this.textoArtista.set(consulta.artista);
        }
        this.buscar();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.#espera);
      this.#pedido?.unsubscribe();
    });
  }

  protected escribir(campo: 'texto' | 'textoArtista', event: Event): void {
    this[campo].set((event.target as HTMLInputElement).value);
    clearTimeout(this.#espera);
    this.#espera = setTimeout(() => this.enviar(), ESPERA_MS);
  }

  protected enviar(tipo: TipoBusqueda = this.consulta().tipo): void {
    clearTimeout(this.#espera);
    const nueva = { q: this.texto().trim(), tipo, artista: this.textoArtista().trim() };
    this.#enviado = JSON.stringify(nueva);
    void this.#router.navigate([], {
      queryParams: {
        q: nueva.q || null,
        tipo: tipo === 'all' ? null : tipo,
        artista: nueva.artista || null,
      },
      // A letter more is not a new page in the history.
      replaceUrl: true,
    });
  }

  protected limpiar(): void {
    this.texto.set('');
    this.textoArtista.set('');
    this.enviar('all');
  }

  /** From the start, or the next page when there is something already. */
  protected buscar(desde = 0): void {
    this.#pedido?.unsubscribe();
    const { q, tipo, artista } = this.consulta();
    this.fallo.set(false);
    if (desde === 0 && !this.caido()) this.paginas.set([]);
    if (!q) {
      this.paginas.set([]);
      this.cargando.set(false);
      return;
    }
    this.cargando.set(true);
    this.#pedido = this.#http
      .get<Busqueda>('/api/search', {
        params: {
          q,
          kind: tipo,
          offset: desde,
          ...(artista && tipo !== 'artists' && { artist: artista }),
        },
      })
      .subscribe({
        next: (pagina) => {
          this.paginas.update((previas) => (desde === 0 ? [pagina] : [...previas, pagina]));
          this.cargando.set(false);
        },
        error: () => {
          this.fallo.set(true);
          this.cargando.set(false);
        },
      });
  }
}
