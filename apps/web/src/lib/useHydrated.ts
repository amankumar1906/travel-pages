import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False in server-rendered HTML, true once React is running in the browser.
 * Forms keep their submit button disabled until then so an early tap cannot
 * fall through to a native submit that reloads the page and drops the input.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
