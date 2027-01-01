import { escapeHtml, formatDateTime, formatRupiah } from '../utils/format.js';

const LINE_WIDTH = 32;

const bluetoothState = {
  device: null,
  characteristic: null,
};

export function isBluetoothConnected() {
  return Boolean(bluetoothState.device?.gatt?.connected && bluetoothState.characteristic);
}

export function getConnectedPrinterName() {
  return bluetoothState.device?.name || null;
}

export async function connectBluetoothPrinter() {
  if (!navigator.bluetooth) {
    throw new Error('Browser ini tidak mendukung Web Bluetooth. Gunakan Mode Browser Print 58mm.');
  }

  const device = await navigator.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: [
      '000018f0-0000-1000-8000-00805f9b34fb',
      '0000ff00-0000-1000-8000-00805f9b34fb',
      '49535343-fe7d-4ae5-8fa9-9fafd205e455',
      'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    ],
  });

  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  let writableChar = null;

  for (const svc of services) {
    const chars = await svc.getCharacteristics();
    for (const ch of chars) {
      if (ch.properties.write || ch.properties.writeWithoutResponse) {
        writableChar = ch;
        break;
      }
    }
    if (writableChar) break;
  }

  if (!writableChar) {
    throw new Error('Printer Bluetooth terhubung, namun karakteristik cetak ESC/POS tidak ditemukan.');
  }

  bluetoothState.device = device;
  bluetoothState.characteristic = writableChar;
  return device.name || 'Printer Thermal 58mm';
}

function padCenter(text, width = LINE_WIDTH) {
  const s = String(text || '').slice(0, width);
  const left = Math.max(0, Math.floor((width - s.length) / 2));
  return ' '.repeat(left) + s;
}

function padPair(left, right, width = LINE_WIDTH) {
  const l = String(left || '');
  const r = String(right || '');
  const space = Math.max(1, width - l.length - r.length);
  if (l.length + r.length + 1 > width) {
    const clippedL = l.slice(0, Math.max(4, width - r.length - 1));
    return clippedL + ' ' + r;
  }
  return l + ' '.repeat(space) + r;
}

function wrapText(text, width = LINE_WIDTH, indent = '') {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  const maxContent = Math.max(1, width - indent.length);
  let current = indent;

  for (const w of words) {
    if (w.length > maxContent) {
      if (current.trim()) {
        lines.push(current);
        current = indent;
      }
      for (let i = 0; i < w.length; i += maxContent) {
        const part = w.slice(i, i + maxContent);
        if (i + maxContent < w.length) {
          lines.push(indent + part);
        } else {
          current = indent + part;
        }
      }
      continue;
    }

    if ((current + (current.trim() ? ' ' : '') + w).length > width) {
      if (current.trim()) lines.push(current);
      current = indent + w;
    } else {
      current += (current.trim() ? ' ' : '') + w;
    }
  }
  if (current.trim()) lines.push(current);
  return lines;
}

const SEP = '-'.repeat(LINE_WIDTH);

export function buildCustomerReceiptLines(sale, settings = {}, isReprint = false) {
  const lines = [];
  const push = (text, bold = false, align = 'left') => lines.push({ text, bold, align });

  push(padCenter(settings.cafe_name || 'KLASSIEK'), true, 'center');
  wrapText(settings.cafe_subtitle || 'authentic coffee & traditional drinks').forEach((l) => push(padCenter(l), false, 'center'));
  if (settings.cafe_address) wrapText(settings.cafe_address).forEach((l) => push(padCenter(l), false, 'center'));
  if (settings.cafe_phone) push(padCenter('Telp: ' + settings.cafe_phone), false, 'center');
  push(SEP);

  if (isReprint) {
    push(padCenter('[CETAK ULANG / COPY]'), true, 'center');
  }
  if (sale.status === 'void') {
    push(padCenter('[*** TRANSAKSI VOID ***]'), true, 'center');
    if (sale.voided_at) {
      push(padCenter('Void: ' + formatDateTime(sale.voided_at)), false, 'center');
    }
  }

  const orderTag = sale.order_type === 'dine_in'
    ? `DINE-IN${sale.table_no ? ' | MEJA ' + sale.table_no : ''}`
    : 'TAKEAWAY';

  push(padPair('No', sale.invoice_no || '-'));
  push(padPair('Tipe', orderTag), true);
  if (sale.order_type === 'dine_in') {
    if (sale.pax_count) push(padPair('Jumlah', `${sale.pax_count} orang`));
  } else if (sale.takeaway_channel) {
    push(padPair('Channel', sale.takeaway_channel));
  }
  if (sale.customer_name) push(padPair('Pelanggan', sale.customer_name));
  if (sale.customer_whatsapp) push(padPair('WhatsApp', sale.customer_whatsapp));
  push(padPair('Waktu', formatDateTime(sale.created_at)));
  push(padPair('Kasir', `${sale.cashier_name || '-'} (${sale.shift_code || 'S01'})`));
  push(SEP);

  (sale.items || []).forEach((item) => {
    wrapText(item.product_name).forEach((l) => push(l, true));
    const leftQty = `${item.qty} x ${formatRupiah(item.unit_price).replace('Rp ', '')}`;
    const rightSub = formatRupiah(item.subtotal).replace('Rp ', '');
    push(padPair(leftQty, rightSub));

    const v = item.variants || item.variants_json || {};
    const customParts = [v.temperature, v.sugar].filter(Boolean);
    if (customParts.length) {
      push(`  - ${customParts.join(', ')}`);
    }
    if (Array.isArray(v.addons) && v.addons.length) {
      v.addons.forEach((a) => push(`  + ${a.name}`));
    }
    if (v.note) {
      wrapText(`Catatan: ${v.note}`, LINE_WIDTH, '  ').forEach((l) => push(l));
    }
  });

  push(SEP);
  push(padPair('Subtotal', formatRupiah(sale.subtotal)));
  if (Number(sale.discount_amount) > 0) {
    push(padPair(`Promo${sale.promo_code ? ' (' + sale.promo_code + ')' : ''}`, '-' + formatRupiah(sale.discount_amount)));
  }
  if (Number(sale.tax_amount) > 0) {
    push(padPair('Pajak PB1', formatRupiah(sale.tax_amount)));
  }
  push(padPair('TOTAL', formatRupiah(sale.grand_total)), true);
  push(SEP);
  push(padPair('Bayar (' + (sale.payment_method_name || '-') + ')', formatRupiah(sale.paid_amount)));
  push(padPair('Kembalian', formatRupiah(sale.change_amount)));
  push(SEP);

  const wifiUser = String(settings.wifi_username || '').trim();
  const wifiPass = String(settings.wifi_password || '').trim();
  if (wifiUser || wifiPass) {
    push(padCenter('INFO WIFI'), true, 'center');
    if (wifiUser) wrapText('WiFi: ' + wifiUser).forEach((l) => push(padCenter(l), false, 'center'));
    if (wifiPass) wrapText('Pass: ' + wifiPass).forEach((l) => push(padCenter(l), false, 'center'));
    push(SEP);
  }

  wrapText(settings.receipt_footer || 'Terima kasih telah berkunjung').forEach((l) => push(padCenter(l), false, 'center'));
  push('');
  return lines;
}

export function buildKitchenTicketLines(sale, settings = {}) {
  const lines = [];
  const push = (text, bold = false, align = 'left') => lines.push({ text, bold, align });

  push(padCenter('TIKET DAPUR / BAR'), true, 'center');
  push(padCenter(settings.cafe_name || 'KLASSIEK'), false, 'center');
  push(SEP);

  const labelParts = [
    sale.order_type === 'dine_in' ? 'DINE-IN' : 'TAKEAWAY',
    sale.order_type === 'dine_in' && sale.table_no ? `MEJA ${String(sale.table_no).toUpperCase()}` : null,
    sale.customer_name ? String(sale.customer_name).toUpperCase() : null,
  ].filter(Boolean);

  push(labelParts.join(' | '), true);
  push(padPair('Inv', sale.invoice_no || '-'));
  push(padPair('Jam', formatDateTime(sale.created_at)));
  push(SEP);

  (sale.items || []).forEach((item) => {
    push(`${item.qty}x ${item.product_name}`, true);
    const v = item.variants || item.variants_json || {};
    const customParts = [v.temperature, v.sugar].filter(Boolean);
    if (customParts.length) {
      push(`   - ${customParts.join(', ')}`);
    }
    if (Array.isArray(v.addons) && v.addons.length) {
      v.addons.forEach((a) => push(`   + ${a.name}`));
    }
    if (v.note) {
      wrapText(`* ${v.note}`, LINE_WIDTH, '   ').forEach((l) => push(l));
    }
  });

  push(SEP);
  push(padCenter('--- SEGERA PROSES ---'), false, 'center');
  push('');
  return lines;
}

export function buildShiftZReportLines(shift, settings = {}) {
  const lines = [];
  const push = (text, bold = false, align = 'left') => lines.push({ text, bold, align });

  push(padCenter(settings.cafe_name || 'KLASSIEK'), true, 'center');
  push(padCenter('Z-REPORT TUTUP SHIFT'), true, 'center');
  push(SEP);
  push(padPair('Shift', `${shift.shift_code} - ${shift.user_name || '-'}`));
  push(padPair('Buka', formatDateTime(shift.opened_at)));
  push(padPair('Tutup', formatDateTime(shift.closed_at || new Date().toISOString())));
  push(SEP);
  push(padPair('Modal Awal', formatRupiah(shift.opening_cash)));
  push(padPair('Jual Tunai', formatRupiah(shift.cash_sales_total || 0)));
  push(padPair('Jual Non-Tunai', formatRupiah(shift.non_cash_sales_total || 0)));
  const nonCashBreakdown = (shift.payment_method_breakdown || []).filter((pm) => pm.cash_flow_type === 'non_cash' && Number(pm.total) > 0);
  for (const pm of nonCashBreakdown) {
    push(padPair(`  ${pm.name} (${pm.trx_count || 0}x)`, formatRupiah(pm.total)));
  }
  if (Number(shift.cash_top_up_total || 0) > 0) {
    push(padPair('Tambah Modal', '+' + formatRupiah(shift.cash_top_up_total)));
  }
  if (Number(shift.cash_drop_total || 0) > 0) {
    push(padPair('Setor Shift', '-' + formatRupiah(shift.cash_drop_total)));
  }
  push(padPair('Keluar Laci', '-' + formatRupiah(shift.cash_drawer_purchases_total || 0)));
  push(SEP);
  push(padPair('Kas Sistem', formatRupiah(shift.expected_cash)), true);
  push(padPair('Fisik Aktual', formatRupiah(shift.actual_cash || 0)), true);
  push(padPair('Selisih Kas', formatRupiah(shift.discrepancy || 0)), true);
  if (shift.status === 'closed' && shift.actual_cash !== null && shift.actual_cash !== undefined) {
    const defaultFloat = Number(settings.default_drawer_float || 300000);
    const actualCash = Number(shift.actual_cash || 0);
    const retainedFloat = Math.min(actualCash, defaultFloat);
    const ownerHandover = Math.max(0, actualCash - defaultFloat);
    push(SEP);
    push(padPair('Sisa Modal Laci', formatRupiah(retainedFloat)));
    push(padPair('Setor ke Owner', formatRupiah(ownerHandover)), true);
  }
  if (shift.notes) {
    push(SEP);
    wrapText('Catatan: ' + shift.notes).forEach((l) => push(l));
  }
  push(SEP);
  push('');
  return lines;
}

function buildEscPosPayload(lines) {
  const encoder = new TextEncoder();
  const chunks = [];
  // ESC @ (initialize)
  chunks.push(new Uint8Array([0x1b, 0x40]));

  for (const line of lines) {
    const alignByte = line.align === 'center' ? 1 : line.align === 'right' ? 2 : 0;
    chunks.push(new Uint8Array([0x1b, 0x61, alignByte])); // ESC a n
    chunks.push(new Uint8Array([0x1b, 0x45, line.bold ? 1 : 0])); // ESC E n
    chunks.push(encoder.encode((line.text || '') + '\n'));
  }

  // Feed 3 lines
  chunks.push(new Uint8Array([0x1b, 0x64, 0x03]));

  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export async function printLinesEscPos(lines) {
  if (!isBluetoothConnected()) {
    await connectBluetoothPrinter();
  }
  const bytes = buildEscPosPayload(lines);
  const CHUNK_SIZE = 100;
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.slice(i, i + CHUNK_SIZE);
    if (bluetoothState.characteristic.properties.writeWithoutResponse) {
      await bluetoothState.characteristic.writeValueWithoutResponse(slice);
    } else {
      await bluetoothState.characteristic.writeValue(slice);
    }
  }
}

export function printLinesBrowser(lines) {
  const root = document.getElementById('thermalPrintRoot');
  if (!root) return;
  root.innerHTML = `<div class="receipt-58mm">${escapeHtml(lines.map((l) => l.text).join('\n'))}</div>`;
  document.body.classList.add('printing-58mm');
  window.print();
  setTimeout(() => {
    document.body.classList.remove('printing-58mm');
  }, 400);
}

export function renderReceiptHtml(lines) {
  return `<div class="receipt-58mm mx-auto p-4 rounded-xl border border-dashed border-[#E5DACB] shadow-inner">${lines
    .map((l) => `<div class="${l.bold ? 'font-bold' : ''}">${escapeHtml(l.text || ' ')}</div>`)
    .join('')}</div>`;
}
