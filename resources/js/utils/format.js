export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatRupiah(amount) {
  const num = Number(amount) || 0;
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(Math.round(num));
  return `${sign}Rp ${abs.toLocaleString('id-ID')}`;
}

export function formatCompactRupiah(amount) {
  const num = Number(amount) || 0;
  const abs = Math.abs(num);
  if (abs >= 1_000_000_000) return `Rp ${(num / 1_000_000_000).toFixed(1)}M`;
  if (abs >= 1_000_000) return `Rp ${(num / 1_000_000).toFixed(1)}jt`;
  if (abs >= 1_000) return `Rp ${Math.round(num / 1_000)}rb`;
  return `Rp ${Math.round(num)}`;
}

export function formatDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateOnly(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function todayYmd() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function generateUuid() {
  if (crypto && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function generateOfflineInvoiceNo(shiftCode, clientUuid) {
  const d = new Date();
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const sc = String(shiftCode || 'S01').replace(/[^A-Z0-9]/gi, '').toUpperCase() || 'S01';
  const suffix = String(clientUuid || generateUuid()).replace(/-/g, '').slice(0, 4).toUpperCase();
  return `INV-${yy}${mm}${dd}-${sc}-${suffix}`;
}

export function sanitizeHexColor(color, fallback = '#B87A3D') {
  const val = String(color ?? '').trim();
  return /^#[0-9A-Fa-f]{6}$/.test(val) ? val : fallback;
}

export function productFallbackSvg(name = 'KL', color = '#B87A3D') {
  const safeColor = sanitizeHexColor(color, '#B87A3D');
  const initials = String(name || 'KL')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase() || 'KL';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">
    <rect width="160" height="160" fill="#F3ECE1"/>
    <circle cx="80" cy="66" r="31" fill="${safeColor}" fill-opacity="0.12" stroke="${safeColor}" stroke-opacity="0.22" stroke-width="1.5"/>
    <g transform="translate(62, 48) scale(1.5)" fill="none" stroke="${safeColor}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
      <path d="M10 2v2"/>
      <path d="M14 2v2"/>
      <path d="M6 2v2"/>
      <path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/>
    </g>
    <text x="80" y="124" text-anchor="middle" fill="#3E2415" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-size="16" font-weight="700" letter-spacing="1.5">${escapeHtml(initials)}</text>
  </svg>`;
  return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

export const RAW_MATERIAL_UNITS = [
  { value: 'gram', label: 'gram (gr)' },
  { value: 'kg', label: 'kg (kilogram)' },
  { value: 'ons', label: 'ons' },
  { value: 'mg', label: 'mg (miligram)' },
  { value: 'ml', label: 'ml (mililiter)' },
  { value: 'liter', label: 'liter (L)' },
  { value: 'cc', label: 'cc' },
  { value: 'galon', label: 'galon' },
  { value: 'pcs', label: 'pcs' },
  { value: 'unit', label: 'unit' },
  { value: 'buah', label: 'buah' },
  { value: 'butir', label: 'butir' },
  { value: 'biji', label: 'biji' },
  { value: 'pack', label: 'pack' },
  { value: 'pouch', label: 'pouch' },
  { value: 'sachet', label: 'sachet' },
  { value: 'bungkus', label: 'bungkus' },
  { value: 'box', label: 'box' },
  { value: 'dus', label: 'dus' },
  { value: 'karton', label: 'karton' },
  { value: 'botol', label: 'botol' },
  { value: 'kaleng', label: 'kaleng' },
  { value: 'jar', label: 'jar' },
  { value: 'toples', label: 'toples' },
  { value: 'cup', label: 'cup' },
  { value: 'gelas', label: 'gelas' },
  { value: 'tabung', label: 'tabung' },
  { value: 'tray', label: 'tray' },
  { value: 'ikat', label: 'ikat' },
  { value: 'lembar', label: 'lembar' },
  { value: 'roll', label: 'roll' },
  { value: 'lusin', label: 'lusin' },
  { value: 'porsi', label: 'porsi' },
  { value: 'shot', label: 'shot' },
];

export function renderUnitOptions(selected = 'gram') {
  const current = String(selected || 'gram').trim();
  const exists = RAW_MATERIAL_UNITS.some((u) => u.value.toLowerCase() === current.toLowerCase());
  const list = exists || !current
    ? RAW_MATERIAL_UNITS
    : [{ value: current, label: current }, ...RAW_MATERIAL_UNITS];

  return list
    .map((u) => {
      const isSelected = u.value.toLowerCase() === current.toLowerCase();
      return `<option value="${escapeHtml(u.value)}" ${isSelected ? 'selected' : ''}>${escapeHtml(u.label)}</option>`;
    })
    .join('');
}

export function downloadCsv(filename, rows) {
  const csv = rows.map((row) =>
    row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')
  ).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
