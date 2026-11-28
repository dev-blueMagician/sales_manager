/**
 * Printing receipts and labels (FR-S7, FR-G11). What to print is rendered into a hidden area outside the app; printing
 * shows only that area. With the shortcut the installer makes, Chrome and Edge print without asking (kiosk printing).
 */
import JsBarcode from 'jsbarcode';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isValidBarcode } from '@sm/shared';

/** Content that only appears on paper. */
export function PrintArea({ children, paper }: { children: ReactNode; paper: '80mm' | 'a4' | 'labels' }) {
  return createPortal(<div className={`print-area print-${paper}`}>{children}</div>, document.body);
}

/** Prints the page's print area, then puts the screen back. */
export function printNow(): void {
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
  // Some browsers don't send afterprint when printing silently.
  setTimeout(done, 1000);
}

/** A barcode drawn as SVG: EAN-13 or UPC when the number is one, else Code 128. */
export function Barcode({ value, height = 40, width = 1.6, fontSize = 12 }: { value: string; height?: number; width?: number; fontSize?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const format = /^\d{13}$/.test(value) && isValidBarcode(value) ? 'EAN13' : /^\d{12}$/.test(value) && isValidBarcode(value) ? 'UPC' : 'CODE128';
    try {
      JsBarcode(ref.current, value, { format, height, width, fontSize, margin: 0, displayValue: true, background: '#ffffff' });
    } catch {
      JsBarcode(ref.current, value, { format: 'CODE128', height, width, fontSize, margin: 0 });
    }
  }, [value, height, width, fontSize]);
  return <svg ref={ref} role="img" aria-label={value} />;
}
