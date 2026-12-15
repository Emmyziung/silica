"use client";

import { useEffect, useRef, useState } from "react";

export type EmailProof = { flowId: string; flowToken: string; challengeId: string; challengeSecret: string };

export function useEmailProof() {
  const once = useRef(false);
  const [proof, setProof] = useState<EmailProof>();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const flowId = fragment.get("flow");
    const flowToken = fragment.get("flow_token");
    const challengeId = fragment.get("challenge");
    const challengeSecret = fragment.get("challenge_secret");
    if (flowId && flowToken && challengeId && challengeSecret) setProof({ flowId, flowToken, challengeId, challengeSecret });
    window.history.replaceState(window.history.state, "", window.location.pathname);
    setReady(true);
  }, []);

  return { proof, ready, clearProof: () => setProof(undefined) };
}
