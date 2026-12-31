import { TestBed } from '@angular/core/testing';
import { Toasts } from '../shared/toasts';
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

describe('while it installs', () => {
  const accept = async (outcome = 'accepted') => {
    const install = open();
    const show = vi.spyOn(TestBed.inject(Toasts), 'show');
    const prompt = async () => ({ outcome });
    dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt }));
    await install.install();
    return { install, show };
  };

  it('says it only once, when it ended', async () => {
    const { install, show } = await accept();
    expect(install.installing()).toBe(true);
    expect(install.installed()).toBe(false);
    expect(show).not.toHaveBeenCalled();
    dispatchEvent(new Event('appinstalled'));
    dispatchEvent(new Event('appinstalled'));
    expect(install.installing()).toBe(false);
    expect(install.installed()).toBe(true);
    expect(show).toHaveBeenCalledExactlyOnceWith('App instalada');
  });

  it('changes nothing when the person says no', async () => {
    const { install } = await accept('dismissed');
    expect(install.installing()).toBe(false);
    expect(install.installed()).toBe(false);
  });

  describe('on Android', () => {
    let apps: unknown[];
    const stubAndroid = (tells: boolean) =>
      vi.stubGlobal('navigator', {
        userAgent: 'Android',
        maxTouchPoints: 5,
        ...(tells && { getInstalledRelatedApps: async () => apps }),
      });
    beforeEach(() => {
      vi.useFakeTimers();
      apps = [];
    });

    it('waits until the app is in the device, and leaves the notice to the system', async () => {
      stubAndroid(true);
      const { install, show } = await accept();
      dispatchEvent(new Event('appinstalled'));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(install.installing()).toBe(true);
      apps = [{}];
      await vi.advanceTimersByTimeAsync(2_000);
      expect(install.installing()).toBe(false);
      expect(install.installed()).toBe(true);
      expect(show).not.toHaveBeenCalled();
    });

    it('does not say that it ended when nothing tells it', async () => {
      stubAndroid(false);
      const { install } = await accept();
      dispatchEvent(new Event('appinstalled'));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(install.installing()).toBe(true);
      expect(install.installed()).toBe(false);
      expect(open().installed()).toBe(true);
    });

    it('knows it after loading the page again', async () => {
      stubAndroid(true);
      apps = [{}];
      const install = open();
      await vi.advanceTimersByTimeAsync(0);
      expect(install.installed()).toBe(true);
    });
  });
});
