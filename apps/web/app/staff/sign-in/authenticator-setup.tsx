import { useEffect, useRef, useState } from "react";
import { toCanvas } from "qrcode";

export function AuthenticatorSetup({ secret, uri }: { secret: string; uri: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const setupKey = useRef<HTMLElement>(null);
  const [copyMessage, setCopyMessage] = useState("");
  const [qrAvailable, setQrAvailable] = useState(true);

  useEffect(() => {
    if (canvas.current) {
      void toCanvas(canvas.current, uri, { width: 196, margin: 3 }).catch(() => setQrAvailable(false));
    }
  }, [uri]);

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopyMessage("Setup key copied.");
    } catch {
      const selection = window.getSelection();
      if (selection && setupKey.current) {
        const range = document.createRange();
        range.selectNodeContents(setupKey.current);
        selection.removeAllRanges();
        selection.addRange(range);
        try {
          if (document.execCommand("copy")) { setCopyMessage("Setup key copied."); return; }
        } catch { /* The key remains selected for manual copying. */ }
      }
      setCopyMessage("Copy the selected setup key manually.");
    }
  }

  return <div className="staff-setup-key staff-stack">
    {qrAvailable && <>
      <p>Scan this QR code with your authenticator app.</p>
      <canvas ref={canvas} role="img" aria-label="Authenticator setup QR code" />
    </>}
    <p>Or enter the setup key in your app.</p>
    <code ref={setupKey} aria-label="Authenticator setup key">{secret}</code>
    <button className="staff-button staff-button-secondary" type="button" onClick={() => void copyKey()}>Copy setup key</button>
    <span role="status">{copyMessage}</span>
  </div>;
}
