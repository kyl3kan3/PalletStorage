"use client";

import { useEffect, useRef, useState } from "react";

type Detector = { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorClass = new (o: { formats: string[] }) => Detector;
const detector = () => (globalThis as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

/**
 * Hand scanners type the code and press Enter, so a plain text box is the scanner. Where the phone's
 * browser can read barcodes itself, a camera button appears next to it.
 */
export function ScanInput({ name, label, placeholder, autoFocus, hideLabel, defaultValue }: { name: string; label: string; placeholder?: string; autoFocus?: boolean; hideLabel?: boolean; defaultValue?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [can, setCan] = useState(false);
  const [on, setOn] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => setCan(Boolean(detector() && navigator.mediaDevices)), []);
  useEffect(() => {
    if (!on) return;
    let stop = false, stream: MediaStream | undefined;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stop || !video.current) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
        const d = new (detector()!)({ formats: ["code_128", "qr_code"] });
        while (!stop && video.current) {
          const [hit] = await d.detect(video.current).catch(() => []);
          if (hit && input.current) { input.current.value = hit.rawValue; setOn(false); input.current.form?.requestSubmit(); return; }
          await new Promise((r) => setTimeout(r, 150));
        }
      } catch { setNote("The camera is blocked. Allow it in the browser, or type the code."); setOn(false); }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [on]);
  return (
    <div className="scan">
      <label className={hideLabel ? "bare" : ""}>
        <span className={hideLabel ? "sr" : ""}>{label}</span>
        <input ref={input} name={name} placeholder={placeholder} autoFocus={autoFocus} defaultValue={defaultValue} data-first autoComplete="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="go" />
      </label>
      {can && <button type="button" className="btn quiet" onClick={() => setOn(!on)}>{on ? "Stop" : "Camera"}</button>}
      {on && <video ref={video} muted playsInline />}
      {note && <p className="hint">{note}</p>}
    </div>
  );
}
