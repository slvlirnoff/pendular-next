import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

/** The ticket's barcode content as a QR code (the demo shows Aztec content as QR). */
export function Qr({ value, label }: { value: string; label: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(value, { margin: 1, width: 256, errorCorrectionLevel: 'M' }).then(setSrc).catch(() => setSrc(''));
  }, [value]);
  return src ? <img className="qr" src={src} alt={label} /> : <div className="qr" aria-label={label} />;
}
