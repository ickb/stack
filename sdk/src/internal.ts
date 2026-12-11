import type { BuildInternals, State, StateInternals } from "./conversion/types.ts";

/**
 * The key of what the SDK keeps for itself on a state or a build result, created here and
 * never exported from the entry, so no app reads it or makes it up; a spread copies it
 * (sdk/docs/state_read.md). Rejected: a class with `#private` fields and a `WeakMap` keyed
 * by the state, since a spread, as a React state update makes, loses both; `Symbol.for`,
 * whose global registry hands the key to a hand-made state or another SDK copy; the key in
 * the public type, which API Extractor would make export the internals' type.
 */
const INTERNAL = Symbol("@ickb/sdk internal");

/**
 * `value`, carrying `internal` under the SDK's own key and tagged so that libraries which
 * rebuild a plain object from its string keys, such as TanStack Query's structural sharing,
 * keep it whole (sdk/docs/state_read.md).
 */
export function withInternal<T extends object, I extends StateInternals | BuildInternals>(
  value: T,
  internal: I,
): T & { [INTERNAL]: I } {
  return Object.assign(value, {
    [INTERNAL]: internal,
    [Symbol.toStringTag]: "@ickb/sdk",
  });
}

/**
 * What the build needs of a state beyond its public fields. A state another copy of the
 * SDK read, or one made by hand, has none: a defect.
 */
export function internalsOf(state: State): StateInternals {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- only withInternal sets the key, and no module outside the SDK can name it.
  const internals = (state as { [INTERNAL]?: StateInternals })[INTERNAL];
  if (internals === undefined) {
    throw new Error("state missing");
  }
  return internals;
}

/**
 * The send deadline a build result carries. A result made outside the build has none to
 * check, so it is a defect, as a state without its internals is. A state spread over a
 * result replaces the result's internals under the shared key with its own, which hold no
 * deadline field, so the field's presence, not the key's, marks a build result.
 */
export function broadcastBeforeOf(built: object): BuildInternals["broadcastBefore"] {
  // eslint-disable-next-line no-restricted-syntax -- only withInternal sets the key, which no module outside the SDK can name.
  const internals = (built as { [INTERNAL]?: Partial<BuildInternals> })[INTERNAL];
  if (internals === undefined || !("broadcastBefore" in internals)) {
    throw new Error("build result missing");
  }
  return internals.broadcastBefore;
}
