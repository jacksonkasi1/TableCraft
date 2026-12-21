import { useState, useMemo, useCallback } from "react";
import { useUrlState } from "./use-url-state";

/**
 * Type for the setState function that might return a Promise.
 */
type SetStateWithPromise<T> = (
  value: T | ((prevValue: T) => T)
) => Promise<URLSearchParams> | undefined;

/**
 * Creates a state hook that conditionally uses URL state or regular React state
 * based on a configuration flag.
 */
export function createConditionalStateHook(enableUrlState: boolean) {
  return function useConditionalState<T>(
    key: string,
    defaultValue: T,
    options: {
      immediate?: boolean;
      serialize?: (value: T) => string;
      deserialize?: (value: string) => T;
    } = {}
  ): readonly [T, SetStateWithPromise<T>] {
    // Always call both hooks to satisfy React hooks rules
    const [regularState, setRegularState] = useState<T>(defaultValue);
    const [urlState, setUrlState] = useUrlState<T>(key, defaultValue, {
      ...options,
      enabled: enableUrlState,
    });

    const setRegularStateWrapper = useCallback(
      (valueOrUpdater: T | ((prevValue: T) => T)) => {
        setRegularState(valueOrUpdater);
        return undefined;
      },
      []
    );

    return useMemo(() => {
      if (enableUrlState) {
        return [urlState, setUrlState] as const;
      }
      return [regularState, setRegularStateWrapper] as const;
    }, [enableUrlState, regularState, urlState, setUrlState, setRegularStateWrapper]);
  };
}