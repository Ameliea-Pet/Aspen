"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";

export const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();

type TurnstileAPI = {
  render: (container: HTMLElement, options: {
    sitekey: string;
    size: "flexible" | "compact";
    appearance: "interaction-only";
    callback: (token: string) => void;
    "expired-callback": () => void;
    "error-callback": () => boolean;
    "timeout-callback": () => void;
  }) => string;
  remove: (id: string) => void;
};

export function Turnstile({ onToken }: { onToken: (token: string) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const node = container.current;
    if (!siteKey || !node) return;
    let active = true;
    const fail = () => {
      if (active) {
        onToken("");
        setFailed(true);
      }
      return true;
    };
    const api = (window as Window & { turnstile?: TurnstileAPI }).turnstile;
    if (!ready || !api) {
      const timer = window.setTimeout(fail, 15000);
      return () => window.clearTimeout(timer);
    }
    let id: string;
    try {
      id = api.render(node, {
        sitekey: siteKey,
        size: node.clientWidth < 300 ? "compact" : "flexible",
        appearance: "interaction-only",
        callback(token) {
          if (active) {
            setFailed(false);
            onToken(token);
          }
        },
        "expired-callback": () => { if (active) onToken(""); },
        "timeout-callback": fail,
        "error-callback": fail,
      });
    } catch {
      fail();
      return;
    }
    return () => {
      active = false;
      api.remove(id);
    };
  }, [ready, attempt, onToken]);

  if (!siteKey) return null;
  return (
    <div className="empty:hidden">
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        onReady={() => setReady(true)}
        onError={() => setFailed(true)}
      />
      <div ref={container} />
      {failed && (
        <p role="alert" className="text-sm text-red-700">
          Security check unavailable.{" "}
          <button type="button" className="underline" onClick={() => {
            if (!ready) return window.location.reload();
            setFailed(false);
            setAttempt((value) => value + 1);
          }}>{ready ? "Retry" : "Reload page"}</button>
        </p>
      )}
    </div>
  );
}
