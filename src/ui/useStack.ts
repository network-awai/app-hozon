// Screen stack with the system back gesture: each pushed screen adds a
// history entry, and Back (Android, browser, keyboard) pops it.
import { useCallback, useEffect, useRef, useState } from "react";

export function useStack<S>(initial: S[] = []) {
  const [stack, setStack] = useState<S[]>(initial);
  const pushed = useRef(0);
  useEffect(() => {
    const onPop = () => {
      pushed.current = Math.max(0, pushed.current - 1);
      setStack((s) => s.slice(0, -1));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const push = useCallback((screen: S) => {
    pushed.current += 1;
    window.history.pushState({ depth: Date.now() }, "");
    setStack((s) => [...s, screen]);
  }, []);
  const pop = useCallback(() => {
    if (pushed.current > 0) window.history.back();
    else setStack((s) => s.slice(0, -1));
  }, []);
  const reset = useCallback(() => {
    pushed.current = 0;
    setStack([]);
  }, []);
  return { top: stack.at(-1), depth: stack.length, push, pop, reset };
}
