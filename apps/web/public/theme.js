/*
 * Before the first paint, so the page never flashes in the other theme. It is a file because the
 * policy of the page does not allow inline scripts. `core/theme.ts` goes on from here.
 */
(() => {
  let chosen = null;
  try {
    chosen = localStorage.getItem('vinlist.theme');
  } catch {
    // Some browsers do not let use it.
  }
  const dark = chosen ? chosen === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? '#3f0857' : '#cc99eb');
})();
