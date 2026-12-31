import { TestBed } from '@angular/core/testing';
import { Theme } from './theme';

let system: { matches: boolean; change: () => void };
const open = () => {
  TestBed.resetTestingModule();
  const theme = TestBed.inject(Theme);
  TestBed.tick();
  return theme;
};
const shown = () => {
  TestBed.tick();
  return document.documentElement.dataset['theme'];
};

beforeEach(() => {
  localStorage.clear();
  system = { matches: false, change: () => undefined };
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return system.matches;
    },
    addEventListener: (_: string, change: () => void) => (system.change = change),
    removeEventListener: () => undefined,
  }));
});
afterEach(() => vi.unstubAllGlobals());

const systemIs = (dark: boolean) => {
  system.matches = dark;
  system.change();
};

it('follows the system until the person chooses', () => {
  const theme = open();
  expect(shown()).toBe('light');
  systemIs(true);
  expect(shown()).toBe('dark');
  theme.toggle();
  expect(shown()).toBe('light');
  systemIs(false);
  systemIs(true);
  expect(shown()).toBe('light');
});

it('remembers what was chosen', () => {
  open().toggle();
  expect(open().dark()).toBe(true);
  expect(shown()).toBe('dark');
});
