import { useCallback, useEffect, useRef } from "react";
import { useBlocker } from "react-router-dom";
import { useConfirm } from "../components/ConfirmDialog";

export function useLeaveGuard(dirty) {
  const confirm = useConfirm();
  const leaving = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname
  );

  useEffect(() => {
    if (blocker.state !== "blocked") return undefined;
    let active = true;
    confirm({
      title: "Leave without saving?",
      message: "You have changes on this page that are not saved yet. If you leave now, they will be lost.",
      confirmLabel: "Leave without saving",
      cancelLabel: "Stay on this page",
      danger: true,
      icon: "warning",
    }).then((ok) => {
      if (!active) return;
      if (ok) blocker.proceed();
      else blocker.reset();
    });
    return () => {
      active = false;
    };
  }, [blocker.state]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return useCallback(() => {
    leaving.current = true;
  }, []);
}
