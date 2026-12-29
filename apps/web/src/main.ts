import { isDevMode } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/app.config';

bootstrapApplication(App, appConfig).catch((error: unknown) => console.error(error));

/** Without it the app works the same, only not offline. A new version is used the next time. */
if (!isDevMode() && 'serviceWorker' in navigator) {
  const register = () => navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  // The files it keeps wait for the first page.
  if (document.readyState === 'complete') void register();
  else addEventListener('load', register, { once: true });
}
