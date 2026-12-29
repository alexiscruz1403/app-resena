import { TestBed } from '@angular/core/testing';
import { Install } from './install';

const DAY = 24 * 60 * 60 * 1000;
const open = () => {
  TestBed.resetTestingModule();
  return TestBed.inject(Install);
};
const stubStandalone = (matches: boolean) =>
  vi.stubGlobal('matchMedia', () => ({ matches, addEventListener: () => undefined }));

beforeEach(() => {
  localStorage.clear();
  stubStandalone(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('hides the banner for thirty days after "Ahora no"', () => {
  vi.useFakeTimers();
  expect(open().bannerShown()).toBe(true);
  open().dismissBanner();
  expect(open().bannerShown()).toBe(false);
  vi.advanceTimersByTime(29 * DAY);
  expect(open().bannerShown()).toBe(false);
  vi.advanceTimersByTime(2 * DAY);
  expect(open().bannerShown()).toBe(true);
});

it('does not offer what is already installed', () => {
  stubStandalone(true);
  const install = open();
  expect(install.installed()).toBe(true);
  expect(install.bannerShown()).toBe(false);
  expect(install.shouldOffer()).toBe(false);
});

it('installs with the button when the browser lets it, and only once', async () => {
  const install = open();
  expect(install.ready()).toBe(false);
  const prompt = vi.fn(async () => ({ outcome: 'accepted' }));
  dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt }));
  expect(install.ready()).toBe(true);
  await install.install();
  expect(prompt).toHaveBeenCalledOnce();
  expect(install.ready()).toBe(false);
  dispatchEvent(new Event('appinstalled'));
  expect(open().installed()).toBe(true);
});
