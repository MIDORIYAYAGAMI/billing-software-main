// Printer Utilities & Hardware Bridge for Sherif Garments Desktop POS

export interface PrinterDevice {
  name: string;
  displayName: string;
  isDefault: boolean;
}

export interface PrinterConfig {
  printerName: string; // e.g. "POS80" or "" for system default
  paperWidth: '58 mm' | '80 mm';
  silentPrint: boolean; // Direct thermal print with zero Windows popups
  autoPrintOnPayment: boolean;
  duplicateReceipt: boolean;
  openDrawer: boolean;
}

const STORAGE_KEY = 'sherif_pos_printer_config';

export function getPrinterConfig(): PrinterConfig {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        printerName: parsed.printerName || '',
        paperWidth: parsed.paperWidth === '58 mm' ? '58 mm' : '80 mm',
        silentPrint: parsed.silentPrint !== undefined ? Boolean(parsed.silentPrint) : true,
        autoPrintOnPayment: parsed.autoPrintOnPayment !== undefined ? Boolean(parsed.autoPrintOnPayment) : true,
        duplicateReceipt: Boolean(parsed.duplicateReceipt),
        openDrawer: parsed.openDrawer !== undefined ? Boolean(parsed.openDrawer) : true,
      };
    }
  } catch (err) {
    console.error('Error reading printer config:', err);
  }

  // Default POS configuration
  return {
    printerName: '',
    paperWidth: '80 mm',
    silentPrint: true, // Default to direct silent printing for thermal POS
    autoPrintOnPayment: true,
    duplicateReceipt: false,
    openDrawer: true,
  };
}

export function savePrinterConfig(config: Partial<PrinterConfig>): PrinterConfig {
  const current = getPrinterConfig();
  const updated = { ...current, ...config };
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    }
  } catch (err) {
    console.error('Error saving printer config:', err);
  }
  return updated;
}

export async function getInstalledPrinters(): Promise<PrinterDevice[]> {
  if (typeof window !== 'undefined' && (window as any).nexusflowDesktop?.getPrinters) {
    try {
      const list = await (window as any).nexusflowDesktop.getPrinters();
      if (Array.isArray(list)) {
        return list.map((p: any) => ({
          name: p.name || '',
          displayName: p.displayName || p.name || '',
          isDefault: Boolean(p.isDefault),
        }));
      }
    } catch (err) {
      console.warn('Could not query desktop printers:', err);
    }
  }
  return [];
}

export async function printReceipt(options?: {
  silentOverride?: boolean;
  html?: string;
  copies?: number;
}): Promise<{ success: boolean; error?: string | null }> {
  const config = getPrinterConfig();
  const isDesktop = typeof window !== 'undefined' && Boolean((window as any).nexusflowDesktop?.printReceipt);

  const silent = options?.silentOverride !== undefined ? options.silentOverride : config.silentPrint;

  if (isDesktop && (window as any).nexusflowDesktop?.printReceipt) {
    try {
      const res = await (window as any).nexusflowDesktop.printReceipt({
        silent,
        deviceName: config.printerName || undefined,
        pageSize: config.paperWidth === '58 mm' ? '58mm' : '80mm',
        copies: options?.copies || 1,
        html: options?.html,
      });
      return res;
    } catch (err: any) {
      console.error('Desktop silent print failed, falling back to window.print():', err);
    }
  }

  // Web browser fallback
  window.print();
  return { success: true };
}

export async function printTestReceipt(storeName = 'SHERIF GARMENTS'): Promise<{ success: boolean; error?: string | null }> {
  const config = getPrinterConfig();
  const now = new Date().toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const widthStyle = config.paperWidth === '58 mm' ? '48mm' : '72mm';

  const testHtml = `
    <div style="width:${widthStyle};margin:0 auto;text-align:center;font-family:monospace;font-size:12px;color:#000;">
      <h2 style="margin:0 0 4px 0;font-size:16px;font-weight:900;">${storeName.toUpperCase()}</h2>
      <p style="margin:0 0 6px 0;font-size:11px;font-weight:600;letter-spacing:0.1em;">*** TEST RECEIPT ***</p>
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      
      <table style="width:100%;font-size:11px;margin:6px 0;text-align:left;">
        <tr>
          <td style="padding:2px 0;">Date:</td>
          <td style="padding:2px 0;text-align:right;">${now}</td>
        </tr>
        <tr>
          <td style="padding:2px 0;">Printer:</td>
          <td style="padding:2px 0;text-align:right;font-weight:bold;">${config.printerName || 'System Default'}</td>
        </tr>
        <tr>
          <td style="padding:2px 0;">Roll Width:</td>
          <td style="padding:2px 0;text-align:right;">${config.paperWidth}</td>
        </tr>
        <tr>
          <td style="padding:2px 0;">Mode:</td>
          <td style="padding:2px 0;text-align:right;">${config.silentPrint ? 'Direct Thermal ⚡' : 'System Dialog'}</td>
        </tr>
      </table>

      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <p style="margin:8px 0;font-size:13px;font-weight:bold;">THERMAL PRINTER OK</p>
      <p style="margin:2px 0 10px 0;font-size:10px;color:#333;">Billing & Inventory System Ready</p>
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div style="height:25mm;"></div>
    </div>
  `;

  return printReceipt({
    html: testHtml,
    silentOverride: config.silentPrint,
  });
}
