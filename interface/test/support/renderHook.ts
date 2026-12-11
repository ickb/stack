import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { act, createElement, StrictMode, type ReactElement } from "react";
import { fakeDom } from "./dom.ts";

/**
 * Renders `hook(props)` in a real React root on the fake document.
 *
 * Each render and the unmount run inside `act`, so when they resolve the effects, their
 * cleanups and the state writes those cause have committed, and `result.current` holds
 * what the hook returned in the last commit. A component called as the hook returns its
 * element unrendered, for the test to inspect. `strict` renders under StrictMode, which
 * runs every effect, its cleanup, then the effect again on mount. `queryClient` provides
 * the client the hook's queries run in.
 */
export async function renderHook<P, R>(
  hook: (props: P) => R,
  props: NoInfer<P>,
  { strict = false, queryClient }: { strict?: boolean; queryClient?: QueryClient } = {},
): Promise<{
  result: { readonly current: R };
  rerender: (props: P) => Promise<void>;
  unmount: () => Promise<void>;
}> {
  const { createRoot, restoreNow } = await fakeDom();
  const root = createRoot();
  let rendered: { value: R } | undefined;
  function Probe({ props: current }: Readonly<{ props: P }>): null {
    rendered = { value: hook(current) };
    return null;
  }
  const rerender = async (next: P): Promise<void> => {
    await inAct(() => {
      let element: ReactElement = createElement(Probe, { props: next });
      if (queryClient !== undefined) {
        element = createElement(QueryClientProvider, { client: queryClient }, element);
      }
      root.render(strict ? createElement(StrictMode, undefined, element) : element);
    });
  };
  await rerender(props);
  return {
    result: {
      get current(): R {
        if (rendered === undefined) {
          throw new Error("The hook has not rendered");
        }
        return rendered.value;
      },
    },
    rerender,
    unmount: async (): Promise<void> => {
      await inAct(() => {
        root.unmount();
      });
      restoreNow();
    },
  };
}

/**
 * Runs `update` inside `act`, so the renders and effects it causes, including those of
 * the promise it returns, commit before it resolves.
 */
export async function inAct(update: () => void | Promise<void>): Promise<void> {
  // act's typed overload for a void callback returns nothing to await; the async form
  // settles once React has flushed the work the update caused.
  await act(async () => {
    await update();
  });
}

/** Lets pending promises and timers settle inside `act`, then flushes what they rendered. */
export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

/** A promise the test settles from outside: `Promise.withResolvers`, which ES2023 lacks. */
export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
} {
  let settlers: Pick<ReturnType<typeof deferred<T>>, "resolve" | "reject"> | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    settlers = { resolve, reject };
  });
  // The executor runs synchronously, so the settlers are set by now.
  if (settlers === undefined) {
    throw new Error("The promise executor did not run");
  }
  return { promise, ...settlers };
}
