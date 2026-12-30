/** `localStorage`, for what is not worth a problem: some browsers do not let use it. */
export const localSetting = (name: string) => {
  const key = `vinlist.${name}`;
  return {
    get(): string | null {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(value: string): void {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Only for this visit, then.
      }
    },
    clear(): void {
      try {
        localStorage.removeItem(key);
      } catch {
        // There was nothing to clear.
      }
    },
  };
};
