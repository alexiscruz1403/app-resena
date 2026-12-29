/*
 * The service worker of Angular keeps the files of the app. The API and other sites go straight to
 * the network: an answer of the API is never kept here, and the policy of the page would block a
 * cover of Spotify asked from a service worker.
 */
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    event.stopImmediatePropagation();
  }
});
importScripts('./ngsw-worker.js');
