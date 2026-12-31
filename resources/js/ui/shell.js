import { store, refreshIcons, can } from '../state.js';
import { cleanupContainerUI, enhanceContainerUI } from './plugins.js';
import { escapeHtml, formatRupiah } from '../utils/format.js';
import {
  buildCustomerReceiptLines,
  buildKitchenTicketLines,
  connectBluetoothPrinter,
  getConnectedPrinterName,
  isBluetoothConnected,
  printLinesBrowser,
  printLinesEscPos,
  renderReceiptHtml,
} from '../pos/printer58mm.js';

export function showToast(message, type = 'success') {
  const stack = document.getElementById('toastStack');
  if (!stack) return;

  const styles = {
    success: { bg: 'bg-white border-[#15803D]/30', icon: 'check-circle-2', color: 'text-[#15803D]' },
    error: { bg: 'bg-white border-[#B91C1C]/30', icon: 'alert-circle', color: 'text-[#B91C1C]' },
    warning: { bg: 'bg-white border-[#B45309]/35', icon: 'alert-triangle', color: 'text-[#B45309]' },
    info: { bg: 'bg-white border-[#B87A3D]/40', icon: 'info', color: 'text-[#B87A3D]' },
  };
  const cfg = styles[type] || styles.info;

  const toast = document.createElement('div');
  toast.className = `pointer-events-auto animate-toast flex items-center gap-3 px-4 py-3 rounded-2xl border shadow-float ${cfg.bg}`;
  toast.innerHTML = `
    <i data-lucide="${cfg.icon}" class="w-4 h-4 shrink-0 ${cfg.color}"></i>
    <p class="text-[13px] font-medium text-[#3E2415] flex-1">${escapeHtml(message)}</p>
    <button onclick="this.parentElement.remove()" class="text-[#6E5849] hover:text-[#3E2415] p-0.5"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
  `;
  stack.appendChild(toast);
  refreshIcons(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(16px)';
    toast.style.transition = 'all 0.25s ease';
    setTimeout(() => toast.remove(), 260);
  }, 3600);
}

export function openModal(html, maxWidth = 'max-w-lg') {
  const root = document.getElementById('modalRoot');
  const dialog = document.getElementById('modalDialog');
  if (!root || !dialog) return;
  cleanupContainerUI(dialog);
  dialog.className = `relative w-full ${maxWidth} bg-white rounded-2xl border border-[#E5DACB] shadow-float overflow-hidden animate-modal max-h-[90vh] flex flex-col`;
  dialog.innerHTML = html;
  root.classList.remove('hidden');
  root.classList.add('flex');
  refreshIcons(dialog);
  enhanceContainerUI(dialog);
}

export function closeModal() {
  const root = document.getElementById('modalRoot');
  const dialog = document.getElementById('modalDialog');
  if (!root) return;
  if (dialog) cleanupContainerUI(dialog);
  root.classList.add('hidden');
  root.classList.remove('flex');
  if (dialog) dialog.innerHTML = '';
}

export function openConfirmDeleteModal({ title = 'Konfirmasi Hapus', message = 'Data ini akan dihapus secara permanen.', confirmLabel = 'Ya, Hapus', onConfirm }) {
  openModal(`
    <div class="px-6 py-4 bg-[#FEE2E2] border-b border-[#B91C1C]/20 flex items-center justify-between">
      <div class="flex items-center gap-2 text-[#B91C1C]">
        <i data-lucide="alert-triangle" class="w-4 h-4"></i>
        <h3 class="font-bold text-base">${escapeHtml(title)}</h3>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#B91C1C] hover:bg-white/50"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <div class="p-6 space-y-4 text-xs">
      <p class="text-[#3E2415] leading-relaxed">${escapeHtml(message)}</p>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold text-[#6E5849] hover:bg-[#FAF6F0]">Batal</button>
        <button id="confirmDeleteModalBtn" type="button" class="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white font-semibold">${escapeHtml(confirmLabel)}</button>
      </div>
    </div>
  `, 'max-w-md');

  document.getElementById('confirmDeleteModalBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('confirmDeleteModalBtn');
    if (btn) btn.disabled = true;
    try {
      await onConfirm();
      closeModal();
    } catch (err) {
      if (btn) btn.disabled = false;
      showToast(err?.message || 'Gagal menghapus data.', 'error');
    }
  });
}

export function openDrawer(html) {
  const root = document.getElementById('drawerRoot');
  const panel = document.getElementById('drawerPanel');
  if (!root || !panel) return;
  cleanupContainerUI(panel);
  panel.innerHTML = html;
  root.classList.remove('hidden');
  root.classList.add('flex');
  refreshIcons(panel);
  enhanceContainerUI(panel);
}

export function closeDrawer() {
  const root = document.getElementById('drawerRoot');
  const panel = document.getElementById('drawerPanel');
  if (!root) return;
  if (panel) cleanupContainerUI(panel);
  root.classList.add('hidden');
  root.classList.remove('flex');
  if (panel) panel.innerHTML = '';
}

export function toggleDropdown(id) {
  const target = document.getElementById(id);
  if (!target) return;
  const isHidden = target.classList.contains('hidden');
  closeAllDropdowns();
  if (isHidden) {
    target.classList.remove('hidden');
    if (id === 'notifDropdown') renderNotifications();
  }
}

export function closeAllDropdowns() {
  document.querySelectorAll('.dropdown-panel').forEach((el) => el.classList.add('hidden'));
  const gs = document.getElementById('globalSearchDropdown');
  if (gs) gs.classList.add('hidden');
}

export function toggleMobileSidebar(show) {
  const sb = document.getElementById('appSidebar');
  const bd = document.getElementById('mobileSidebarBackdrop');
  if (!sb || !bd) return;
  if (show) {
    sb.classList.remove('-translate-x-full');
    bd.classList.remove('hidden');
  } else {
    sb.classList.add('-translate-x-full');
    bd.classList.add('hidden');
  }
}

export function toggleDesktopCollapse() {
  store.sidebarCollapsed = !store.sidebarCollapsed;
  const sb = document.getElementById('appSidebar');
  if (sb) {
    sb.classList.toggle('is-collapsed', store.sidebarCollapsed);
  }
}

export function getNavGroupsForRole() {
  const definitions = [
    {
      key: 'main',
      title: 'Utama',
      items: [{ id: 'dashboard', label: 'Dashboard', icon: 'layout-grid', perm: 'dashboard.read' }],
    },
    {
      key: 'ops',
      title: 'Operasional',
      items: [
        { id: 'pos', label: 'Kasir (POS)', icon: 'shopping-bag', perm: 'pos.read' },
        { id: 'history', label: 'Riwayat & Void', icon: 'receipt-text', perm: 'history.read' },
        { id: 'shift', label: 'Buka / Tutup Shift', icon: 'clock', perm: 'shift.read' },
        { id: 'purchases-non-stock', label: 'Operasional Harian', icon: 'banknote', perm: 'purchases_non_stock.read' },
      ],
    },
    {
      key: 'logistics',
      title: 'Logistik & Inventori',
      items: [
        { id: 'purchases-stock-in', label: 'Stock In Bahan Baku', icon: 'truck', perm: 'purchases_stock_in.read' },
        { id: 'warehouse', label: 'Stok Gudang', icon: 'warehouse', perm: 'warehouse.read' },
        { id: 'warehouse-stock-out', label: 'Stock Out Bahan Baku', icon: 'arrow-up-right', perm: 'warehouse_stock_out.read' },
        { id: 'warehouse-opname', label: 'Stok Opname', icon: 'clipboard-list', perm: 'warehouse_opname.read' },
        { id: 'warehouse-movements', label: 'Kartu Mutasi Gudang', icon: 'arrow-left-right', perm: 'warehouse_movements.read' },
      ],
    },
    {
      key: 'master',
      title: 'Data Master',
      items: [
        { id: 'master-categories', label: 'Master Kategori', icon: 'layers', perm: 'master_categories.read' },
        { id: 'master-products', label: 'Master Menu & Produk', icon: 'coffee', perm: 'master_products.read' },
        { id: 'master-raw-materials', label: 'Master Bahan Baku', icon: 'package', perm: 'master_raw_materials.read' },
        { id: 'master-promos', label: 'Master Promo', icon: 'tag', perm: 'master_promos.read' },
        { id: 'master-suppliers', label: 'Master Supplier', icon: 'building-2', perm: 'master_suppliers.read' },
        { id: 'master-payment-methods', label: 'Master Metode Bayar', icon: 'credit-card', perm: 'master_payment_methods.read' },
        { id: 'master-addons', label: 'Master Varian & Add-On', icon: 'sliders', perm: 'master_addons.read' },
      ],
    },
    {
      key: 'reports',
      title: 'Laporan',
      items: [{ id: 'reports', label: 'Pusat Laporan', icon: 'bar-chart-3', perm: 'reports.read' }],
    },
    {
      key: 'system',
      title: 'Sistem & Audit',
      items: [
        { id: 'users', label: 'Manajemen Pengguna', icon: 'users', perm: 'users.read' },
        { id: 'settings', label: 'Pengaturan Sistem', icon: 'settings', perm: 'settings.read' },
        { id: 'activity-log', label: 'Log Aktivitas', icon: 'shield-check', perm: 'activity_log.read' },
      ],
    },
  ];

  return definitions
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => can(item.perm)),
    }))
    .filter((group) => group.items.length > 0);
}

function getLowStockStats() {
  const low = (store.rawMaterials || []).filter((m) => Number(m.current_stock) <= Number(m.min_stock));
  return {
    count: low.length,
    hasOut: low.some((m) => Number(m.current_stock) <= 0),
  };
}

export function renderSidebar() {
  const container = document.getElementById('sidebarNavContainer');
  if (!container) return;

  const groups = getNavGroupsForRole();
  const currentId = store.activeView;
  if (currentId.startsWith('master-')) store.sidebarGroups.master = true;
  const lowStock = getLowStockStats();
  const badgeTone = lowStock.hasOut
    ? 'bg-[#B91C1C] text-white'
    : 'bg-[#F59E0B] text-[#2A170D]';

  container.innerHTML = groups
    .map((g) => {
      const open = store.sidebarGroups[g.key] !== false;
      const showGroupBadge = g.key === 'logistics' && !open && lowStock.count > 0;
      return `
      <div class="pt-0.5">
        <button onclick="window.KlassiekApp.toggleSidebarGroup('${g.key}')" class="sidebar-group-title w-full flex items-center justify-between px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#E5DACB]/60 hover:text-white transition-colors">
          <span class="flex items-center gap-1.5">
            <span>${escapeHtml(g.title)}</span>
            ${
              showGroupBadge
                ? `<span class="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold font-finance leading-none ${badgeTone}">${lowStock.count}</span>`
                : ''
            }
          </span>
          <i data-lucide="${open ? 'chevron-up' : 'chevron-down'}" class="w-3.5 h-3.5"></i>
        </button>
        <nav class="${open ? 'mt-0.5 space-y-0.5' : 'hidden'}">
          ${g.items
            .map((item) => {
              const active = currentId === item.id;
              const isWarehouse = item.id === 'warehouse';
              const badgeHtml =
                isWarehouse && lowStock.count > 0
                  ? `<span id="sidebarLowStockBadge" title="${lowStock.count} bahan baku stok menipis/habis" class="sidebar-label ml-auto px-1.5 py-0.5 rounded-full text-[10px] font-bold font-finance leading-none ${badgeTone}">${lowStock.count}</span>`
                  : '';
              return `
              <button data-nav-id="${item.id}" onclick="window.KlassiekApp.navigateTo('${item.id}')" title="${escapeHtml(item.label)}" class="nav-item ${active ? 'active' : ''} w-full flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] text-[#E5DACB]/85 relative">
                <i data-lucide="${item.icon}" class="w-[17px] h-[17px] shrink-0 ${active ? 'text-[#B87A3D]' : ''}"></i>
                <span class="sidebar-label truncate text-left flex-1">${escapeHtml(item.label)}</span>
                ${badgeHtml}
              </button>`;
            })
            .join('')}
        </nav>
      </div>`;
    })
    .join('');

  refreshIcons(container);
  renderSidebarShiftCard();
}

export function updateSidebarActiveState(activeId) {
  const container = document.getElementById('sidebarNavContainer');
  if (!container || container.children.length === 0) {
    renderSidebar();
    return;
  }

  if (activeId.startsWith('master-') && store.sidebarGroups.master === false) {
    store.sidebarGroups.master = true;
    renderSidebar();
    return;
  }

  const buttons = container.querySelectorAll('button[data-nav-id]');
  if (buttons.length === 0) {
    renderSidebar();
    return;
  }

  buttons.forEach((btn) => {
    const isActive = btn.dataset.navId === activeId;
    btn.classList.toggle('active', isActive);
    const icon = btn.querySelector('svg, i[data-lucide]');
    if (icon) {
      icon.classList.toggle('text-[#B87A3D]', isActive);
    }
  });
}

export function updateBottomNavActiveState(activeId) {
  const nav = document.getElementById('mobileBottomNav');
  if (!nav) return;

  nav.querySelectorAll('button[data-bottom-nav-id]').forEach((btn) => {
    const isActive = btn.dataset.bottomNavId === activeId;
    btn.classList.toggle('active', isActive);
    if (isActive) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });
}

export function renderViewSkeleton(container) {
  if (!container) return;
  container.innerHTML = `
    <div class="space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="space-y-2">
          <div class="h-6 w-52 rounded-lg bg-[#E5DACB]/70 animate-pulse"></div>
          <div class="h-3.5 w-80 max-w-full rounded-md bg-[#E5DACB]/45 animate-pulse"></div>
        </div>
        <div class="h-9 w-36 rounded-xl bg-[#E5DACB]/60 animate-pulse"></div>
      </div>
      <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card p-5 space-y-3.5">
        <div class="h-9 w-full rounded-xl bg-[#F3ECE1]/80 animate-pulse"></div>
        <div class="h-11 w-full rounded-xl bg-[#FAF6F0] animate-pulse"></div>
        <div class="h-11 w-full rounded-xl bg-[#FAF6F0]/80 animate-pulse"></div>
        <div class="h-11 w-full rounded-xl bg-[#FAF6F0]/60 animate-pulse"></div>
      </div>
    </div>
  `;
}

export function renderSidebarShiftCard() {
  const card = document.getElementById('sidebarShiftCard');
  if (!card) return;

  const shift = store.activeShift;
  if (shift) {
    card.innerHTML = `
      <div class="sidebar-promo-full">
        <div class="flex items-center justify-between mb-1">
          <span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#FAF6F0]">
            <span class="w-2 h-2 rounded-full bg-[#15803D] ring-2 ring-[#DCFCE7]/30"></span>
            Shift ${escapeHtml(shift.shift_code)} Aktif
          </span>
          <span class="text-[10px] text-[#E5DACB]/70">${escapeHtml(shift.user_name || '')}</span>
        </div>
        <p class="text-[11px] text-[#E5DACB]/80">Uang di Laci:</p>
        <p class="font-finance font-bold text-sm text-[#B87A3D] mt-0.5">${formatRupiah(shift.expected_cash)}</p>
        <button onclick="window.KlassiekApp.navigateTo('shift')" class="mt-2.5 w-full py-1.5 px-3 rounded-xl text-[11.5px] font-semibold text-white bg-[#B87A3D] hover:bg-[#9E652E] transition-colors">
          Kelola / Tutup Shift
        </button>
      </div>
      <button onclick="window.KlassiekApp.navigateTo('shift')" title="Shift Aktif" class="hidden [[data-collapsed=true]_&]:flex w-full justify-center text-[#B87A3D]">
        <i data-lucide="clock" class="w-5 h-5"></i>
      </button>
    `;
  } else {
    card.innerHTML = `
      <div class="sidebar-promo-full">
        <div class="flex items-center gap-1.5 mb-1">
          <i data-lucide="clock" class="w-4 h-4 text-[#B87A3D]"></i>
          <span class="text-[12px] font-bold text-[#FAF6F0]">Belum Ada Shift Aktif</span>
        </div>
        <p class="text-[11px] text-[#E5DACB]/75 mb-2.5 leading-snug">Buka shift kasir terlebih dahulu sebelum memproses order POS.</p>
        <button onclick="window.KlassiekApp.navigateTo('shift')" class="w-full py-1.5 px-3 rounded-xl text-[11.5px] font-semibold text-white bg-[#B87A3D] hover:bg-[#9E652E] transition-colors">
          Buka Shift Sekarang
        </button>
      </div>
    `;
  }
  refreshIcons(card);
}

export async function syncActiveShiftState() {
  if (!store.isOnline) {
    renderSidebar();
    updateTopbarStatus();
    return null;
  }
  try {
    const [{ apiFetch }, { idbSet }] = await Promise.all([
      import('../api.js'),
      import('../pwa/idb.js'),
    ]);
    const resp = await apiFetch('/api/shifts/current');
    store.activeShift = resp.active_shift ?? null;
    if (typeof resp.drawer_balance === 'number') {
      store.drawerBalance = resp.drawer_balance;
      await idbSet('drawer_balance', resp.drawer_balance);
    }
    await idbSet('active_shift', store.activeShift);
    renderSidebar();
    updateTopbarStatus();
    return resp;
  } catch (_) {
    return null;
  }
}

export function updateTopbarStatus() {
  const user = store.user;
  if (user) {
    const initials = user.name
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0])
      .join('')
      .toUpperCase();
    const avatar = document.getElementById('headerAvatarCircle');
    const nameEl = document.getElementById('headerUserName');
    const roleEl = document.getElementById('headerUserRole');
    const dName = document.getElementById('dropdownUserName');
    const dEmail = document.getElementById('dropdownUserEmail');
    const dRole = document.getElementById('dropdownUserRoleBadge');
    if (avatar) avatar.textContent = initials;
    if (nameEl) nameEl.textContent = user.name;
    if (roleEl) roleEl.textContent = user.role;
    if (dName) dName.textContent = user.name;
    if (dEmail) dEmail.textContent = user.email;
    if (dRole) dRole.textContent = user.role;
  }

  const btn = document.getElementById('pwaSyncBadgeBtn');
  const dot = document.getElementById('pwaStatusDot');
  const label = document.getElementById('pwaStatusLabel');
  const qBadge = document.getElementById('pwaQueueCountBadge');

  if (btn && dot && label && qBadge) {
    if (store.isSyncing) {
      btn.className = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold border bg-[#FEF3C7] text-[#B45309] border-[#B45309]/25';
      dot.className = 'w-2 h-2 rounded-full bg-[#B45309]';
      label.textContent = 'Menyinkronkan...';
    } else if (!store.isOnline) {
      btn.className = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold border bg-[#FEF3C7] text-[#B45309] border-[#B45309]/25';
      dot.className = 'w-2 h-2 rounded-full bg-[#B91C1C]';
      label.textContent = 'Offline (Mode Lokal Aktif)';
    } else if (store.outboxCount > 0) {
      btn.className = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold border bg-[#FEF3C7] text-[#B45309] border-[#B45309]/25';
      dot.className = 'w-2 h-2 rounded-full bg-[#B45309]';
      label.textContent = 'Menunggu Sync';
    } else {
      btn.className = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold border bg-[#DCFCE7] text-[#15803D] border-[#15803D]/25';
      dot.className = 'w-2 h-2 rounded-full bg-[#15803D]';
      label.textContent = 'Online (Tersinkron)';
    }

    if (store.outboxCount > 0) {
      qBadge.textContent = String(store.outboxCount);
      qBadge.classList.remove('hidden');
    } else {
      qBadge.classList.add('hidden');
    }
  }

  // Notification count badge (low stock + pending offline queue)
  const lowStock = getLowStockStats();
  const totalAlerts = lowStock.count + (store.outboxCount > 0 ? 1 : 0);
  const nBadge = document.getElementById('notifDot');
  if (nBadge) {
    nBadge.textContent = totalAlerts > 99 ? '99+' : String(totalAlerts);
    nBadge.classList.toggle('hidden', totalAlerts === 0);
    nBadge.classList.toggle('bg-[#B91C1C]', lowStock.hasOut);
    nBadge.classList.toggle('bg-[#B45309]', !lowStock.hasOut);
  }

  // Keep sidebar low-stock badge synced even when only updateTopbarStatus() is called
  if (can('warehouse.read') && store.sidebarGroups.logistics !== false) {
    const sbBadge = document.getElementById('sidebarLowStockBadge');
    if ((sbBadge ? Number(sbBadge.textContent) : 0) !== lowStock.count) {
      renderSidebar();
      refreshIcons();
    }
  }

  const printerLabel = document.getElementById('printerHeaderLabel');
  if (printerLabel) {
    printerLabel.textContent = isBluetoothConnected() ? (getConnectedPrinterName() || 'BT 58mm') : '58mm';
  }

  renderSidebarShiftCard();
}

export function renderNotifications() {
  const list = document.getElementById('notifListContainer');
  const countBadge = document.getElementById('notifCountBadge');
  if (!list) return;

  const items = [];
  if (store.outboxCount > 0) {
    items.push({
      type: 'warning',
      title: `${store.outboxCount} Data Menunggu Sinkronisasi`,
      desc: 'Transaksi offline tersimpan aman di IndexedDB dan akan dikirim otomatis saat koneksi pulih.',
      action: "window.KlassiekApp.closeAllDropdowns(); window.KlassiekApp.triggerManualSync()",
    });
  }

  (store.rawMaterials || [])
    .filter((m) => m.current_stock <= m.min_stock)
    .forEach((m) => {
      items.push({
        type: m.current_stock <= 0 ? 'danger' : 'warning',
        title: `${m.name} (${m.current_stock <= 0 ? 'Habis' : 'Menipis'})`,
        desc: `Stok saat ini: ${m.current_stock} ${m.unit} (batas min: ${m.min_stock} ${m.unit}).`,
        action: "window.KlassiekApp.closeAllDropdowns(); window.KlassiekApp.navigateTo('warehouse')",
      });
    });

  if (countBadge) countBadge.textContent = `${items.length}`;

  if (items.length === 0) {
    list.innerHTML = `<div class="p-6 text-center text-xs text-[#6E5849]">Semua stok aman & data tersinkron.</div>`;
    return;
  }

  list.innerHTML = items
    .map(
      (n) => `
      <button onclick="${n.action}" class="w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-[#FAF6F0] transition-colors">
        <span class="w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
          n.type === 'danger' ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#FEF3C7] text-[#B45309]'
        }">
          <i data-lucide="alert-triangle" class="w-3.5 h-3.5"></i>
        </span>
        <div class="min-w-0">
          <p class="text-xs font-bold text-[#3E2415] truncate">${escapeHtml(n.title)}</p>
          <p class="text-[11px] text-[#6E5849] mt-0.5 leading-snug">${escapeHtml(n.desc)}</p>
        </div>
      </button>`
    )
    .join('');
  refreshIcons();
}

export function handleGlobalSearch(query) {
  const dropdown = document.getElementById('globalSearchDropdown');
  if (!dropdown) return;
  const q = String(query || '').trim().toLowerCase();
  if (!q) {
    dropdown.classList.add('hidden');
    return;
  }

  const matchedProducts = (store.products || [])
    .filter((p) => `${p.name} ${p.sku} ${p.category_name || ''}`.toLowerCase().includes(q))
    .slice(0, 4);

  const matchedSales = (store.recentSales || [])
    .filter((s) => `${s.invoice_no} ${s.customer_name || ''} ${s.table_no || ''}`.toLowerCase().includes(q))
    .slice(0, 4);

  const matchedRaw = (store.rawMaterials || [])
    .filter((r) => `${r.name} ${r.code}`.toLowerCase().includes(q))
    .slice(0, 3);

  if (!matchedProducts.length && !matchedSales.length && !matchedRaw.length) {
    dropdown.innerHTML = `
      <div class="p-6 text-center">
        <i data-lucide="search-x" class="w-6 h-6 text-[#6E5849]/50 mx-auto mb-1.5"></i>
        <p class="text-xs font-semibold text-[#3E2415]">Tidak ditemukan hasil untuk "${escapeHtml(query)}"</p>
      </div>`;
  } else {
    let html = '';
    if (matchedProducts.length) {
      html += `<div class="px-3.5 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#6E5849]">Menu Kasir</div>`;
      html += matchedProducts
        .map(
          (p) => `
          <button onclick="window.KlassiekApp.closeAllDropdowns(); window.KlassiekApp.navigateTo('pos')" class="w-full px-3.5 py-2 flex items-center justify-between hover:bg-[#FAF6F0] text-left">
            <div>
              <p class="text-xs font-semibold text-[#3E2415]">${escapeHtml(p.name)}</p>
              <p class="text-[11px] text-[#6E5849]">${escapeHtml(p.sku)} · ${escapeHtml(p.category_name || '')}</p>
            </div>
            <span class="font-finance text-xs font-bold text-[#B87A3D]">${formatRupiah(p.price)}</span>
          </button>`
        )
        .join('');
    }
    if (matchedSales.length) {
      html += `<div class="px-3.5 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#6E5849] border-t border-[#E5DACB]">Invoice Penjualan</div>`;
      html += matchedSales
        .map(
          (s) => `
          <button onclick="window.KlassiekApp.closeAllDropdowns(); window.KlassiekApp.navigateTo('history')" class="w-full px-3.5 py-2 flex items-center justify-between hover:bg-[#FAF6F0] text-left">
            <div>
              <p class="font-finance text-xs font-bold text-[#3E2415]">${escapeHtml(s.invoice_no)}</p>
              <p class="text-[11px] text-[#6E5849]">${escapeHtml(s.customer_name || s.order_type)}</p>
            </div>
            <span class="font-finance text-xs font-bold text-[#3E2415]">${formatRupiah(s.grand_total)}</span>
          </button>`
        )
        .join('');
    }
    if (matchedRaw.length) {
      html += `<div class="px-3.5 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#6E5849] border-t border-[#E5DACB]">Bahan Baku Gudang</div>`;
      html += matchedRaw
        .map(
          (r) => `
          <button onclick="window.KlassiekApp.closeAllDropdowns(); window.KlassiekApp.navigateTo('warehouse')" class="w-full px-3.5 py-2 flex items-center justify-between hover:bg-[#FAF6F0] text-left">
            <div>
              <p class="text-xs font-semibold text-[#3E2415]">${escapeHtml(r.name)}</p>
              <p class="text-[11px] text-[#6E5849]">${escapeHtml(r.code)}</p>
            </div>
            <span class="font-finance text-xs font-bold text-[#6E5849]">${r.current_stock} ${escapeHtml(r.unit)}</span>
          </button>`
        )
        .join('');
    }
    dropdown.innerHTML = html;
  }
  dropdown.classList.remove('hidden');
  refreshIcons();
}

export function openPrinterStatusModal() {
  const connected = isBluetoothConnected();
  const mode = store.settings?.printer_mode || 'bluetooth_escpos';

  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex items-center justify-between">
      <div class="flex items-center gap-2">
        <i data-lucide="printer" class="w-4 h-4 text-[#B87A3D]"></i>
        <h3 class="font-bold text-base text-[#3E2415]">Koneksi Printer Thermal 58mm</h3>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#6E5849] hover:bg-white/60"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <div class="p-6 space-y-4 text-xs">
      <div class="p-4 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] space-y-1.5">
        <p class="text-[#6E5849]">Mode Printer Default (Pengaturan):</p>
        <p class="font-bold text-sm text-[#3E2415]">${mode === 'bluetooth_escpos' ? 'Direct ESC/POS (Web Bluetooth 58mm)' : 'Browser Print CSS (@page 58mm)'}</p>
        <p class="text-[11px] text-[#6E5849] mt-1">Status Bluetooth saat ini:
          <span class="font-bold ${connected ? 'text-[#15803D]' : 'text-[#B45309]'}">
            ${connected ? 'Terhubung (' + escapeHtml(getConnectedPrinterName() || 'Printer 58mm') + ')' : 'Belum Dipasangkan'}
          </span>
        </p>
      </div>
      <div class="flex flex-wrap gap-2 justify-end">
        <button onclick="window.KlassiekApp.pairBluetoothPrinter()" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">
          <i data-lucide="bluetooth" class="w-3.5 h-3.5"></i> Hubungkan Printer Bluetooth
        </button>
        <button onclick="window.KlassiekApp.testPrint58mm()" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold">
          <i data-lucide="printer" class="w-3.5 h-3.5"></i> Uji Cetak 58mm
        </button>
      </div>
    </div>
  `);
}

export async function pairBluetoothPrinter() {
  try {
    const name = await connectBluetoothPrinter();
    updateTopbarStatus();
    closeModal();
    showToast(`Printer Bluetooth "${name}" terhubung.`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

export function openReceiptPreviewModal({ title, lines, secondaryTitle = null, secondaryLines = null }) {
  window.__currentPrintLines = lines;
  window.__secondaryPrintLines = secondaryLines;

  openModal(
    `
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex items-center justify-between shrink-0">
      <div class="flex items-center gap-2">
        <i data-lucide="printer" class="w-4 h-4 text-[#B87A3D]"></i>
        <h3 class="font-bold text-base text-[#3E2415]">${escapeHtml(title)}</h3>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#6E5849] hover:bg-white/60"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <div class="p-5 overflow-y-auto bg-[#FAF6F0] space-y-4">
      ${renderReceiptHtml(lines)}
      ${
        secondaryLines
          ? `<div class="pt-2 border-t border-[#E5DACB]">
               <p class="text-center text-[11px] font-bold uppercase tracking-wider text-[#6E5849] mb-2">${escapeHtml(secondaryTitle || 'Tiket Dapur / Bar')}</p>
               ${renderReceiptHtml(secondaryLines)}
             </div>`
          : ''
      }
    </div>
    <div class="px-5 py-3.5 bg-white border-t border-[#E5DACB] flex flex-wrap items-center justify-end gap-2 shrink-0">
      <button onclick="window.KlassiekApp.executePrint58mm('browser', 'primary')" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E5DACB] hover:bg-[#F3ECE1] text-xs font-semibold text-[#3E2415]">
        <i data-lucide="printer" class="w-3.5 h-3.5"></i> Cetak Browser (58mm)
      </button>
      <button onclick="window.KlassiekApp.executePrint58mm('bluetooth', 'primary')" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-xs font-semibold text-white">
        <i data-lucide="bluetooth" class="w-3.5 h-3.5"></i> Cetak Bluetooth ESC/POS
      </button>
      ${
        secondaryLines
          ? `<button onclick="window.KlassiekApp.executePrint58mm('auto', 'secondary')" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-xs font-semibold text-white">
               <i data-lucide="utensils" class="w-3.5 h-3.5"></i> Cetak Tiket Dapur/Bar
             </button>`
          : ''
      }
    </div>
  `,
    'max-w-md'
  );
}

export async function executePrint58mm(mode = 'auto', target = 'primary') {
  const lines = target === 'secondary' ? window.__secondaryPrintLines : window.__currentPrintLines;
  if (!lines) return;

  const preferred = mode === 'auto' ? (store.settings?.printer_mode || 'bluetooth_escpos') : mode;
  if (preferred === 'bluetooth' || preferred === 'bluetooth_escpos') {
    try {
      await printLinesEscPos(lines);
      showToast('Struk berhasil dikirim ke Printer Bluetooth 58mm.', 'success');
      return;
    } catch (err) {
      if (mode === 'bluetooth') {
        showToast(err.message + ' Beralih ke Browser Print...', 'warning');
      }
    }
  }

  printLinesBrowser(lines);
}

export function openSalePrintModal(sale, { isReprint = false, includeKitchen = true } = {}) {
  const receiptLines = buildCustomerReceiptLines(sale, store.settings, isReprint);
  const kitchenLines = includeKitchen ? buildKitchenTicketLines(sale, store.settings) : null;
  openReceiptPreviewModal({
    title: isReprint ? `Pratinjau Cetak Ulang — ${sale.invoice_no}` : `Struk 58mm — ${sale.invoice_no}`,
    lines: receiptLines,
    secondaryTitle: 'Tiket Pesanan Dapur / Bar (58mm)',
    secondaryLines: kitchenLines,
  });
}
