import { Routes } from '@angular/router';
import { catalogGuard } from './core/app-state';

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
    canActivate: [catalogGuard],
    loadComponent: () => import('./features/catalog/search/search').then((m) => m.Search),
  },
  {
    path: 'release/:id',
    title: 'Disco · Vynlist',
    canActivate: [catalogGuard],
    loadComponent: () => import('./features/catalog/release/release').then((m) => m.Release),
  },
  {
    path: 'artist/:id',
    title: 'Artista · Vynlist',
    canActivate: [catalogGuard],
    loadComponent: () => import('./features/catalog/artist/artist').then((m) => m.Artist),
  },
  { path: '**', redirectTo: '' },
];
