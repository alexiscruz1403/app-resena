import { Routes } from '@angular/router';
import { catalogGuard } from './core/app-state';
import { adminGuard, guestGuard, memberGuard, signedInGuard, visitorMatch } from './core/session';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Vinlist',
    loadComponent: () => import('./features/home/home').then((m) => m.Home),
  },
  {
    path: 'feed',
    title: 'Feed · Vinlist',
    canActivate: [memberGuard, catalogGuard],
    loadComponent: () => import('./features/feed/feed').then((m) => m.Feed),
  },
  {
    path: 'search',
    title: 'Buscar · Vinlist',
    canActivate: [memberGuard, catalogGuard],
    loadComponent: () => import('./features/catalog/search/search').then((m) => m.Search),
  },
  {
    path: 'release/:id',
    title: 'Disco · Vinlist',
    canActivate: [memberGuard, catalogGuard],
    loadComponent: () => import('./features/catalog/release/release').then((m) => m.Release),
  },
  {
    path: 'artist/:id',
    title: 'Artista · Vinlist',
    canActivate: [memberGuard, catalogGuard],
    loadComponent: () => import('./features/catalog/artist/artist').then((m) => m.Artist),
  },
  {
    path: 'review/:id',
    title: 'Reseña · Vinlist',
    canActivate: [memberGuard, catalogGuard],
    loadComponent: () => import('./features/reviews/review').then((m) => m.Review),
  },
  {
    path: 'saved',
    title: 'Guardados · Vinlist',
    canActivate: [memberGuard, catalogGuard],
    loadComponent: () => import('./features/saved/saved-page').then((m) => m.SavedPage),
  },
  {
    path: 'install',
    title: 'Instalar la app · Vinlist',
    loadComponent: () => import('./features/install/install-page').then((m) => m.InstallPage),
  },
  {
    path: 'login',
    title: 'Iniciar sesión · Vinlist',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/access/login').then((m) => m.Login),
  },
  {
    path: 'register',
    title: 'Crear cuenta · Vinlist',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/access/register').then((m) => m.Register),
  },
  {
    path: 'invite',
    title: 'Crear cuenta · Vinlist',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/access/register').then((m) => m.Register),
  },
  {
    path: 'confirm-email',
    title: 'Confirmar el email · Vinlist',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/access/confirm-email').then((m) => m.ConfirmEmail),
  },
  {
    path: 'forgot-password',
    title: 'Recuperar la contraseña · Vinlist',
    loadComponent: () => import('./features/access/forgot-password').then((m) => m.ForgotPassword),
  },
  {
    path: 'reset-password',
    title: 'Elegir otra contraseña · Vinlist',
    loadComponent: () => import('./features/access/reset-password').then((m) => m.ResetPassword),
  },
  {
    path: 'terms',
    title: 'Términos de uso · Vinlist',
    loadComponent: () => import('./features/legal/legal').then((m) => m.Terms),
  },
  {
    path: 'privacy',
    title: 'Política de privacidad · Vinlist',
    loadComponent: () => import('./features/legal/legal').then((m) => m.Privacy),
  },
  {
    path: 'accept-terms',
    title: 'Cambiaron los términos · Vinlist',
    canActivate: [signedInGuard],
    loadComponent: () => import('./features/access/accept-terms').then((m) => m.AcceptTerms),
  },
  {
    // Before the username, which can not be "edit".
    path: 'profile/edit',
    title: 'Editar perfil · Vinlist',
    canActivate: [memberGuard],
    loadComponent: () => import('./features/profile/edit-profile').then((m) => m.EditProfile),
  },
  {
    path: 'profile/:username',
    title: 'Perfil · Vinlist',
    canMatch: [visitorMatch],
    loadComponent: () => import('./features/profile/public-profile').then((m) => m.PublicProfile),
  },
  {
    path: 'profile/:username',
    title: 'Perfil · Vinlist',
    canActivate: [memberGuard],
    loadComponent: () => import('./features/profile/profile').then((m) => m.Profile),
  },
  ...(['followers', 'following'] as const).map((kind) => ({
    path: `profile/:username/${kind}`,
    title: 'Seguidores · Vinlist',
    data: { kind },
    canActivate: [memberGuard],
    loadComponent: () => import('./features/people/followers').then((m) => m.Followers),
  })),
  {
    path: 'hidden',
    title: 'Contenido oculto · Vinlist',
    canActivate: [memberGuard],
    loadComponent: () => import('./features/hidden/hidden').then((m) => m.Hidden),
  },
  {
    path: 'account',
    title: 'Cuenta · Vinlist',
    canActivate: [memberGuard],
    loadComponent: () => import('./features/profile/account').then((m) => m.Account),
  },
  {
    path: 'account/password',
    title: 'Cambiar contraseña · Vinlist',
    canActivate: [memberGuard],
    loadComponent: () => import('./features/profile/change-password').then((m) => m.ChangePassword),
  },
  {
    path: 'admin',
    pathMatch: 'full',
    title: 'Resumen · Vinlist',
    canActivate: [adminGuard],
    loadComponent: () => import('./features/admin/summary').then((m) => m.Summary),
  },
  {
    path: 'admin/reports',
    title: 'Denuncias · Vinlist',
    canActivate: [adminGuard],
    loadComponent: () => import('./features/admin/reports').then((m) => m.Reports),
  },
  {
    path: 'admin/platform',
    title: 'Plataforma · Vinlist',
    canActivate: [adminGuard],
    loadComponent: () => import('./features/admin/platform').then((m) => m.Platform),
  },
  {
    path: 'admin/resources',
    title: 'Recursos · Vinlist',
    canActivate: [adminGuard],
    loadComponent: () => import('./features/admin/resources').then((m) => m.Resources),
  },
  { path: '**', redirectTo: '' },
];
