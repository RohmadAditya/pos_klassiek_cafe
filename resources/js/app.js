import { apiFetch, getAuthToken, invalidateApiCache, setAuthToken } from './api.js';
import { buildCustomerReceiptLines } from './pos/printer58mm.js';
import { clearClientSessionData } from './pwa/idb.js';
import {
  applyBootstrapPayload,
  configureSyncHooks,
  hydrateFromIndexedDb,
  processOutboxSync,
  startSyncMonitor,
} from './pwa/sync.js';
import { beginViewRender, can, clearPosDraft, destroyAllCharts, refreshIcons, resetClientStore, store } from './state.js';
import { cleanupContainerUI } from './ui/plugins.js';
import {
  closeAllDropdowns,
  closeDrawer,
  closeModal,
  executePrint58mm,
  handleGlobalSearch,
  openPrinterStatusModal,
  openReceiptPreviewModal,
  pairBluetoothPrinter,
  renderSidebar,
  renderViewSkeleton,
  showToast,
  toggleDesktopCollapse,
  toggleDropdown,
  toggleMobileSidebar,
  updateBottomNavActiveState,
  updateSidebarActiveState,
  updateTopbarStatus,
} from './ui/shell.js';
import {
  renderCashBankAccountsView,
  renderCashBankNonCashierView,
  renderCashBankTransfersView,
} from './views/cashbank.js';
import { renderDashboardView } from './views/dashboard.js';
import { renderForbiddenView } from './views/forbidden.js';
import { renderHistoryView } from './views/history.js';
import { renderLoginView } from './views/login.js';
import { renderMasterSectionView } from './views/master.js';
import { renderPosView } from './views/pos.js';
import { renderNonStockPurchasesView, renderStockInPurchasesView } from './views/purchases.js';
import { renderReportsView } from './views/reports.js';
import { renderActivityLogView, renderSettingsView, renderUsersView } from './views/settings.js';
import { renderShiftView } from './views/shift.js';
import {
  renderWarehouseMovementsView,
  renderWarehouseOpnameView,
  renderWarehouseStockOutView,
  renderWarehouseStockView,
} from './views/warehouse.js';

const VIEW_PERMISSIONS = {
  dashboard: 'dashboard.read',
  pos: 'pos.read',
  history: 'history.read',
  shift: 'shift.read',
  'purchases-stock-in': 'purchases_stock_in.read',
  'purchases-non-stock': 'purchases_non_stock.read',
  warehouse: 'warehouse.read',
  'warehouse-stock-out': 'warehouse_stock_out.read',
  'warehouse-opname': 'warehouse_opname.read',
  'warehouse-movements': 'warehouse_movements.read',
  'master-categories': 'master_categories.read',
  'master-products': 'master_products.read',
  'master-raw-materials': 'master_raw_materials.read',
  'master-promos': 'master_promos.read',
  'master-suppliers': 'master_suppliers.read',
  'master-payment-methods': 'master_payment_methods.read',
  'master-addons': 'master_addons.read',
  reports: 'reports.read',
  users: 'users.read',
  settings: 'settings.read',
  'activity-log': 'activity_log.read',
};

const VIEW_LABELS = {
  dashboard: 'Beranda',
  pos: 'Kasir (POS)',
  history: 'Riwayat & Void',
  shift: 'Buka / Tutup Shift',
  'purchases-stock-in': 'Stock In Bahan Baku',
  'purchases-non-stock': 'Operasional Harian',
  warehouse: 'Stok Gudang',
  'warehouse-stock-out': 'Stock Out Bahan Baku',
  'warehouse-opname': 'Stok Opname',
  'warehouse-movements': 'Kartu Mutasi Gudang',
  cashbank: 'Kas & Bank',
  'cashbank-transfers': 'Mutasi Kas',
  'cashbank-non-cashier': 'Transaksi Non-Kasir',
  'master-categories': 'Master Kategori',
  'master-products': 'Produk',
  'master-raw-materials': 'Master Bahan Baku',
  'master-promos': 'Master Promo',
  'master-suppliers': 'Master Supplier',
  'master-payment-methods': 'Master Metode Bayar',
  'master-addons': 'Master Varian & Add-On',
  reports: 'Laporan',
  users: 'Manajemen Pengguna',
  settings: 'Pengaturan Sistem',
  'activity-log': 'Log Aktivitas',
};

function findFirstAllowedView(user) {
  if (!user) return null;
  const preferred = user.role === 'kasir' ? ['pos', 'dashboard'] : ['dashboard', 'pos'];
  for (const v of preferred) {
    if (isViewAllowed(v)) return v;
  }
  return Object.keys(VIEW_PERMISSIONS).find((v) => isViewAllowed(v)) || null;
}

function defaultViewForUser(user) {
  if (!user) return 'login';
  return findFirstAllowedView(user) || 'pos';
}

function isViewAllowed(view) {
  if (!store.user) return false;
  if (VIEW_PERMISSIONS[view]) {
    return can(VIEW_PERMISSIONS[view]);
  }
  if (['cashbank', 'cashbank-transfers'].includes(view)) {
    return ['superadmin', 'owner', 'spv'].includes(store.user.role);
  }
  if (view === 'cashbank-non-cashier') {
    return ['superadmin', 'owner'].includes(store.user.role);
  }
  return false;
}

function normalizeTargetView(target) {
  if (!target || target === 'default') return defaultViewForUser(store.user);
  if (['cashbank', 'cashbank-transfers', 'cashbank-non-cashier'].includes(target)) {
    return defaultViewForUser(store.user);
  }
  if (target === 'purchases') return 'purchases-stock-in';
  if (target === 'master') return 'master-products';
  if (target.startsWith('master:')) {
    const sec = target.split(':')[1] || 'products';
    const map = {
      categories: 'master-categories',
      products: 'master-products',
      raw_materials: 'master-raw-materials',
      promos: 'master-promos',
      suppliers: 'master-suppliers',
      payment_methods: 'master-payment-methods',
      addons: 'master-addons',
    };
    return map[sec] || 'master-products';
  }
  return target;
}

const VIEW_PATHS = {
  dashboard: '/dashboard',
  pos: '/pos',
  history: '/riwayat',
  shift: '/shift',
  'purchases-stock-in': '/gudang/stock-in',
  'purchases-non-stock': '/operasional-non-stock',
  warehouse: '/gudang',
  'warehouse-stock-out': '/gudang/stock-out',
  'warehouse-opname': '/gudang/opname',
  'warehouse-movements': '/gudang/mutasi',
  cashbank: '/kas-bank',
  'cashbank-transfers': '/kas-bank/mutasi',
  'cashbank-non-cashier': '/kas-bank/non-kasir',
  'master-categories': '/master/categories',
  'master-products': '/master/products',
  'master-raw-materials': '/master/raw-materials',
  'master-promos': '/master/promos',
  'master-suppliers': '/master/suppliers',
  'master-payment-methods': '/master/payment-methods',
  'master-addons': '/master/addons',
  reports: '/laporan',
  users: '/pengguna',
  settings: '/pengaturan',
  'activity-log': '/activity-log',
};

const ASYNC_SKELETON_VIEWS = new Set([
  'history',
  'shift',
  'purchases-stock-in',
  'purchases-non-stock',
  'warehouse',
  'warehouse-stock-out',
  'warehouse-opname',
  'warehouse-movements',
  'cashbank',
  'cashbank-transfers',
  'cashbank-non-cashier',
  'users',
  'settings',
  'activity-log',
]);

function navigateTo(target, { updateUrl = true, replace = false } = {}) {
  if (!store.user) {
    showLoginScreen();
    return;
  }

  const view = normalizeTargetView(target);

  if (!isViewAllowed(view)) {
    store.activeView = 'forbidden';
    store.forbiddenContext = {
      view,
      label: VIEW_LABELS[view] || view,
      permission: VIEW_PERMISSIONS[view] || null,
    };
    document.body.dataset.initialView = view;

    if (updateUrl && VIEW_PATHS[view] && window.location.pathname !== VIEW_PATHS[view]) {
      const method = replace ? 'replaceState' : 'pushState';
      window.history[method]({ view }, '', VIEW_PATHS[view]);
    }

    toggleMobileSidebar(false);
    closeAllDropdowns();
    updateSidebarActiveState(view);
    updateBottomNavActiveState(view);
    updateTopbarStatus();
    renderCurrentView();
    return;
  }

  store.forbiddenContext = null;
  store.activeView = view;
  document.body.dataset.initialView = view;

  if (updateUrl && VIEW_PATHS[view] && window.location.pathname !== VIEW_PATHS[view]) {
    const method = replace ? 'replaceState' : 'pushState';
    window.history[method]({ view }, '', VIEW_PATHS[view]);
  }

  toggleMobileSidebar(false);
  closeAllDropdowns();
  updateSidebarActiveState(view);
  updateBottomNavActiveState(view);
  updateTopbarStatus();
  renderCurrentView();
}

function renderCurrentView() {
  beginViewRender();
  destroyAllCharts();
  const main = document.getElementById('mainContent');
  if (!main) return;
  cleanupContainerUI(main);
  main.scrollTop = 0;

  if (ASYNC_SKELETON_VIEWS.has(store.activeView)) {
    renderViewSkeleton(main);
  }

  switch (store.activeView) {
    case 'dashboard':
      renderDashboardView(main);
      break;
    case 'pos':
      renderPosView(main);
      break;
    case 'history':
      renderHistoryView(main);
      break;
    case 'shift':
      renderShiftView(main);
      break;
    case 'purchases-stock-in':
      renderStockInPurchasesView(main);
      break;
    case 'purchases-non-stock':
      renderNonStockPurchasesView(main);
      break;
    case 'warehouse':
      renderWarehouseStockView(main);
      break;
    case 'warehouse-stock-out':
      renderWarehouseStockOutView(main);
      break;
    case 'warehouse-opname':
      renderWarehouseOpnameView(main);
      break;
    case 'warehouse-movements':
      renderWarehouseMovementsView(main);
      break;
    case 'cashbank':
      renderCashBankAccountsView(main);
      break;
    case 'cashbank-transfers':
      renderCashBankTransfersView(main);
      break;
    case 'cashbank-non-cashier':
      renderCashBankNonCashierView(main);
      break;
    case 'master-categories':
      renderMasterSectionView(main, 'categories');
      break;
    case 'master-products':
      renderMasterSectionView(main, 'products');
      break;
    case 'master-raw-materials':
      renderMasterSectionView(main, 'raw_materials');
      break;
    case 'master-promos':
      renderMasterSectionView(main, 'promos');
      break;
    case 'master-suppliers':
      renderMasterSectionView(main, 'suppliers');
      break;
    case 'master-payment-methods':
      renderMasterSectionView(main, 'payment_methods');
      break;
    case 'master-addons':
      renderMasterSectionView(main, 'addons');
      break;
    case 'reports':
      renderReportsView(main);
      break;
    case 'users':
      renderUsersView(main);
      break;
    case 'settings':
      renderSettingsView(main);
      break;
    case 'activity-log':
      renderActivityLogView(main);
      break;
    case 'forbidden': {
      const fallbackView = findFirstAllowedView(store.user);
      renderForbiddenView(main, {
        ...(store.forbiddenContext || {}),
        role: store.user?.role || '',
        fallbackView,
        fallbackLabel: fallbackView ? (VIEW_LABELS[fallbackView] || fallbackView) : '',
      });
      break;
    }
    default:
      renderPosView(main);
  }

  refreshIcons(main);
}

function showLoginScreen() {
  beginViewRender();
  const nav = document.getElementById('sidebarNavContainer');
  if (nav) nav.innerHTML = '';
  document.getElementById('appShellRoot')?.classList.add('hidden');
  renderLoginView(async (user) => {
    document.getElementById('appShellRoot')?.classList.remove('hidden');
    refreshIcons(document.getElementById('appTopbar'));
    refreshIcons(document.getElementById('appSidebar'));
    refreshIcons(document.getElementById('mobileBottomNav'));
    renderSidebar();
    const initialAttr = document.body.dataset.initialView;
    const target = initialAttr && initialAttr !== 'login' && isViewAllowed(initialAttr)
      ? initialAttr
      : defaultViewForUser(user);
    navigateTo(target);
  });
}

async function logout() {
  closeAllDropdowns();
  closeModal();
  closeDrawer();
  try {
    if (store.isOnline) {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    }
  } catch (_) {}
  await setAuthToken(null);
  await clearClientSessionData({ clearOutbox: true });
  destroyAllCharts();
  invalidateApiCache();
  resetClientStore();
  showLoginScreen();
}

function toggleSidebarGroup(key) {
  store.sidebarGroups[key] = store.sidebarGroups[key] === false;
  renderSidebar();
}

async function triggerManualSync() {
  if (!navigator.onLine) {
    showToast('Perangkat masih offline. Transaksi aman di antrean lokal.', 'warning');
    return;
  }
  invalidateApiCache();
  await processOutboxSync({ showNotice: showToast });
  renderCurrentView();
}

function refreshPage(btn) {
  if (btn) {
    btn.disabled = true;
    btn.querySelector('svg, i')?.classList.add('animate-spin');
  }
  invalidateApiCache();
  if (!navigator.onLine) {
    showToast('Perangkat offline — memuat ulang dari cache lokal.', 'warning');
    setTimeout(() => window.location.reload(), 250);
    return;
  }
  window.location.reload();
}

function testPrint58mm() {
  const sampleSale = {
    invoice_no: 'INV-261216-S01-TEST',
    order_type: 'dine_in',
    table_no: '04',
    customer_name: 'Tamu Klassiek',
    cashier_name: store.user?.name || 'Kasir',
    shift_code: store.activeShift?.shift_code || 'S01',
    created_at: new Date().toISOString(),
    payment_method_name: 'Tunai',
    subtotal: 28000,
    discount_amount: 0,
    tax_amount: 0,
    grand_total: 28000,
    paid_amount: 50000,
    change_amount: 22000,
    status: 'completed',
    items: [
      {
        product_name: 'Kopi Susu Klassiek',
        qty: 1,
        unit_price: 28000,
        subtotal: 28000,
        variants: {
          temperature: 'Iced',
          sugar: 'Less Sugar',
          addons: [{ name: 'Oat Milk' }],
        },
      },
    ],
  };
  openReceiptPreviewModal({
    title: 'Uji Cetak Struk 58mm',
    lines: buildCustomerReceiptLines(sampleSale, store.settings, false),
  });
}

window.KlassiekApp = {
  navigateTo,
  toggleMobileSidebar,
  toggleDesktopCollapse,
  toggleSidebarGroup,
  toggleDropdown,
  closeAllDropdowns,
  closeModal,
  closeDrawer,
  openPrinterStatusModal,
  pairBluetoothPrinter,
  executePrint58mm,
  testPrint58mm,
  triggerManualSync,
  refreshPage,
  logout,
};

document.addEventListener('DOMContentLoaded', async () => {
  configureSyncHooks({
    onStateChange: () => updateTopbarStatus(),
    onAfterSync: () => {
      updateTopbarStatus();
      if (store.user) renderCurrentView();
    },
  });

  // Global search & shortcuts
  const gsInput = document.getElementById('globalSearchInput');
  if (gsInput) {
    gsInput.addEventListener('input', (e) => handleGlobalSearch(e.target.value));
    gsInput.addEventListener('focus', (e) => handleGlobalSearch(e.target.value));
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.dropdown-panel') && !e.target.closest('[onclick*="toggleDropdown"]')) {
      document.querySelectorAll('.dropdown-panel').forEach((el) => el.classList.add('hidden'));
    }
    if (!e.target.closest('#globalSearchInput') && !e.target.closest('#globalSearchDropdown')) {
      document.getElementById('globalSearchDropdown')?.classList.add('hidden');
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      gsInput?.focus();
      gsInput?.select();
    }
    if (e.key === 'Escape') {
      closeModal();
      closeDrawer();
      closeAllDropdowns();
      toggleMobileSidebar(false);
    }
  });

  startSyncMonitor(showToast);

  const token = await getAuthToken();
  if (!token) {
    await clearClientSessionData({ clearOutbox: false });
    resetClientStore();
    showLoginScreen();
    return;
  }

  await hydrateFromIndexedDb();

  if (navigator.onLine) {
    try {
      const boot = await apiFetch('/api/bootstrap');
      await applyBootstrapPayload(boot);
    } catch (err) {
      if (err.status === 401) {
        await setAuthToken(null);
        await clearClientSessionData({ clearOutbox: false });
        resetClientStore();
      }
    }
  }

  if (!store.user) {
    showLoginScreen();
    return;
  }

  document.getElementById('appShellRoot')?.classList.remove('hidden');
  refreshIcons(document.getElementById('appTopbar'));
  refreshIcons(document.getElementById('appSidebar'));
  refreshIcons(document.getElementById('mobileBottomNav'));
  const initialAttr = document.body.dataset.initialView;
  const startView = initialAttr && initialAttr !== 'login'
    ? initialAttr
    : defaultViewForUser(store.user);
  navigateTo(startView, { replace: true });

  window.addEventListener('popstate', (e) => {
    if (!store.user) return;
    const stateView = e.state?.view;
    if (stateView) {
      navigateTo(stateView, { updateUrl: false });
      return;
    }
    const matchedEntry = Object.entries(VIEW_PATHS).find(([, path]) => path === window.location.pathname);
    navigateTo(matchedEntry ? matchedEntry[0] : defaultViewForUser(store.user), { updateUrl: false });
  });
});
