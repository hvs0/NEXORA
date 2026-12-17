'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * Renders the server-provided pairing payload as a QR code, locally in the browser.
 * The payload is the JSON string `{"v":1,"app":"nexora","token":...}` that the apps parse.
 */
export function PairingQr({ payload, size = 240 }: { payload: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: size,
      color: { dark: '#211914', light: '#FFFEFC' },
    })
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [payload, size]);

  if (failed) {
    return <p role="alert" className="text-sm text-[#34271F]/80">Could not draw the QR code. Generate a new one.</p>;
  }
  if (!src) {
    return <div aria-hidden="true" style={{ width: size, height: size }} className="animate-pulse rounded-2xl bg-[#EFE7DC]" />;
  }
  return (
    <Image
      src={src}
      alt="Pairing QR code. Scan it from the NEXORA Android or desktop app before it expires."
      width={size}
      height={size}
      unoptimized
      className="rounded-2xl border border-[#D8C2A4] bg-[#FFFEFC] p-3"
    />
  );
}
