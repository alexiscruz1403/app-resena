import { Routes } from '@angular/router';
import { conCatalogo } from './core/estado';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Vynlist',
    loadComponent: () => import('./features/home/home').then((m) => m.Home),
  },
  {
    path: 'search',
    title: 'Buscar · Vynlist',
    canActivate: [conCatalogo],
    loadComponent: () => import('./features/catalog/buscar/buscar').then((m) => m.Buscar),
  },
  {
    path: 'release/:id',
    title: 'Disco · Vynlist',
    canActivate: [conCatalogo],
    loadComponent: () => import('./features/catalog/disco/disco').then((m) => m.Disco),
  },
  {
    path: 'artist/:id',
    title: 'Artista · Vynlist',
    canActivate: [conCatalogo],
    loadComponent: () => import('./features/catalog/artista/artista').then((m) => m.Artista),
  },
  { path: '**', redirectTo: '' },
];
