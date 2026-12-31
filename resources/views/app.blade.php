<!DOCTYPE html>
<html lang="id" class="scroll-smooth">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <meta name="theme-color" content="#3E2415" />
  <meta name="description" content="Klassiek POS — Sistem Kasir, Inventori Gudang & Keuangan Kafe (Offline-First PWA)" />
  <meta name="csrf-token" content="{{ csrf_token() }}" />
  <title>Klassiek POS — Sistem Kasir, Gudang & Keuangan Kafe</title>

  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" type="image/png" href="/icons/icon-192x192.png" />
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />

  @vite(['resources/css/app.css', 'resources/js/app.js'])
</head>
<body class="h-dvh w-screen overflow-hidden bg-[#FAF6F0] text-[#3E2415] antialiased selection:bg-[#B87A3D]/20" data-initial-view="{{ $initialView ?? '' }}">

  <!-- Mobile Sidebar Backdrop -->
  <div id="mobileSidebarBackdrop" onclick="window.KlassiekApp?.toggleMobileSidebar(false)" class="fixed inset-0 bg-[#2A170D]/50 backdrop-blur-[2px] z-40 hidden lg:hidden transition-opacity"></div>

  <!-- LOGIN GATE OVERLAY (Shown when unauthenticated) -->
  <div id="loginViewRoot" class="fixed inset-0 z-[60] hidden overflow-y-auto bg-[#FAF6F0]"></div>

  <!-- MAIN APPLICATION SHELL (commerce-intelligence floating architecture) -->
  <div id="appShellRoot" class="hidden flex h-dvh w-full overflow-hidden p-0 lg:p-3 gap-0 lg:gap-3">

    <!-- ==================== LEFT SIDEBAR (Espresso #3E2415 + Brass #B87A3D) ==================== -->
    <aside id="appSidebar" class="fixed lg:static inset-y-0 left-0 z-50 w-[256px] shrink-0 bg-[#3E2415] text-[#FAF6F0] lg:rounded-2xl border-r lg:border border-[#2A170D] shadow-float flex flex-col h-full transform -translate-x-full lg:translate-x-0 transition-all duration-300 ease-out">

      <!-- Brand Logo Header (Klassiek) -->
      <div class="px-4 pt-4 pb-3.5 flex items-center justify-between shrink-0 border-b border-white/10">
        <button onclick="window.KlassiekApp?.navigateTo('default')" class="flex items-center gap-2.5 group focus:outline-none text-left min-w-0">
          <div class="w-10 h-10 rounded-xl bg-white border border-[#B87A3D]/50 flex items-center justify-center shrink-0 shadow-sm overflow-hidden p-0.5 group-hover:scale-105 transition-transform">
            <img src="/icons/klassiek-logo.png" alt="Klassiek Logo" class="w-full h-full object-contain" />
          </div>
          <div class="sidebar-label min-w-0">
            <span class="font-brand font-bold text-[18px] tracking-wide text-[#FAF6F0] block leading-none">KLASSIEK</span>
            <span class="text-[10px] text-[#E5DACB]/80 block mt-1 truncate">authentic coffee & drinks</span>
          </div>
        </button>

        <button onclick="window.KlassiekApp?.toggleDesktopCollapse()" title="Ciutkan / Lebarkan Sidebar" class="hidden lg:inline-flex p-1.5 rounded-lg text-[#E5DACB]/70 hover:text-white hover:bg-white/10 transition-colors">
          <i data-lucide="panel-left-close" class="w-4 h-4"></i>
        </button>
        <button onclick="window.KlassiekApp?.toggleMobileSidebar(false)" class="lg:hidden p-1.5 rounded-lg text-[#E5DACB]/70 hover:text-white hover:bg-white/10" aria-label="Tutup menu">
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </div>

      <!-- Scrollable RBAC Navigation Menu -->
      <div id="sidebarNavContainer" class="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        <!-- Populated dynamically by ui/shell.js based on RBAC role -->
      </div>

      <!-- Bottom Shift & PWA Sync Status Card (Adapted from commerce-intelligence promo card) -->
      <div class="p-3 pt-2 shrink-0 border-t border-white/10">
        <div id="sidebarShiftCard" class="rounded-2xl bg-[#2A170D] border border-[#B87A3D]/30 p-3.5">
          <!-- Populated dynamically -->
        </div>
      </div>
    </aside>

    <!-- ==================== RIGHT MAIN COLUMN ==================== -->
    <div class="flex-1 flex flex-col min-w-0 h-full overflow-hidden pb-[calc(65px+env(safe-area-inset-bottom))] lg:pb-0">

      <!-- Sticky Topbar Header -->
      <header id="appTopbar" class="sticky top-0 z-30 bg-white lg:rounded-2xl border-b lg:border border-[#E5DACB] shadow-card px-3 sm:px-4 lg:px-5 h-[58px] lg:h-[62px] flex items-center justify-between gap-2 sm:gap-3 shrink-0">

        <!-- Left: Mobile Menu + Compact Global Search -->
        <div class="flex items-center gap-2 sm:gap-2.5 flex-1 min-w-0">
          <button onclick="window.KlassiekApp?.toggleMobileSidebar(true)" class="lg:hidden p-2 -ml-1 rounded-xl text-[#3E2415] hover:bg-[#F3ECE1] transition-colors shrink-0" aria-label="Buka menu">
            <i data-lucide="menu" class="w-5 h-5"></i>
          </button>

          <div class="relative flex-1 min-w-0 max-w-[165px] sm:max-w-[230px] lg:max-w-[280px]">
            <i data-lucide="search" class="w-4 h-4 text-[#6E5849] absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input
              id="globalSearchInput"
              type="text"
              autocomplete="off"
              placeholder="Cari menu, invoice, bahan..."
              class="w-full bg-[#F3ECE1]/65 hover:bg-[#F3ECE1] focus:bg-white border border-transparent focus:border-[#B87A3D] focus:ring-4 focus:ring-[#B87A3D]/15 rounded-xl pl-8 sm:pl-9 pr-2.5 sm:pr-14 py-2 text-[12px] sm:text-[13px] text-[#3E2415] placeholder:text-[#6E5849]/75 outline-none transition-all truncate"
            />
            <div class="hidden sm:flex items-center gap-0.5 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">
              <kbd class="px-1.5 py-0.5 text-[10px] font-semibold text-[#6E5849] bg-white border border-[#E5DACB] rounded">⌘</kbd>
              <kbd class="px-1.5 py-0.5 text-[10px] font-semibold text-[#6E5849] bg-white border border-[#E5DACB] rounded">K</kbd>
            </div>
            <div id="globalSearchDropdown" class="hidden fixed sm:absolute left-3 right-3 sm:left-0 sm:right-auto sm:w-80 lg:w-96 sm:max-w-[calc(100vw-2rem)] top-[64px] sm:top-[calc(100%+8px)] bg-white rounded-2xl border border-[#E5DACB] shadow-float z-50 overflow-hidden max-h-[380px] overflow-y-auto"></div>
          </div>
        </div>

        <!-- Right: Connection Status + Queue, Refresh, Printer Status, Alerts, User Profile -->
        <div class="flex items-center gap-1 sm:gap-2 shrink-0">
          <!-- Connection Status & Offline Queue Badge -->
          <button id="pwaSyncBadgeBtn" onclick="window.KlassiekApp?.triggerManualSync()" data-tooltip="Status Koneksi & Sinkronisasi PWA" data-tooltip-pos="bottom" class="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold border transition-all">
            <span id="pwaStatusDot" class="w-2 h-2 rounded-full"></span>
            <span id="pwaStatusLabel" class="hidden md:inline">Online (Tersinkron)</span>
            <span id="pwaQueueCountBadge" class="hidden px-1.5 py-0.2 rounded-full bg-[#B87A3D] text-white text-[10px] font-bold font-finance">0</span>
          </button>

          <!-- Refresh Page Button -->
          <button
            id="refreshPageBtn"
            type="button"
            onclick="window.KlassiekApp?.refreshPage(this)"
            data-tooltip="Muat Ulang Halaman"
            data-tooltip-pos="bottom"
            aria-label="Muat ulang halaman"
            title="Muat ulang halaman"
            class="w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center text-[#6E5849] hover:text-[#3E2415] hover:bg-[#F3ECE1] active:scale-95 transition-all shrink-0"
          >
            <i data-lucide="refresh-cw" class="w-[17px] h-[17px]"></i>
          </button>

          <!-- Printer 58mm Quick Modal -->
          <button id="printerHeaderBtn" onclick="window.KlassiekApp?.openPrinterStatusModal()" data-tooltip="Printer Thermal 58mm" data-tooltip-pos="bottom" class="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#F3ECE1]/80 hover:bg-[#F3ECE1] border border-[#E5DACB] text-[11.5px] font-semibold text-[#3E2415] transition-colors">
            <i data-lucide="printer" class="w-3.5 h-3.5 text-[#B87A3D]"></i>
            <span id="printerHeaderLabel" class="hidden xl:inline">58mm</span>
          </button>

          <!-- Notification Bell -->
          <div class="relative">
            <button id="notifToggleBtn" onclick="window.KlassiekApp?.toggleDropdown('notifDropdown')" data-tooltip="Notifikasi Sistem & Stok Menipis" data-tooltip-pos="bottom" class="relative w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center text-[#6E5849] hover:text-[#3E2415] hover:bg-[#F3ECE1] transition-colors">
              <i data-lucide="bell" class="w-[18px] h-[18px]"></i>
              <span id="notifDot" class="hidden absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#B91C1C] text-white text-[10px] font-bold font-finance leading-[18px] text-center ring-2 ring-white">0</span>
            </button>
            <div id="notifDropdown" class="dropdown-panel hidden fixed sm:absolute right-3 left-3 sm:left-auto sm:right-0 top-[64px] sm:top-[calc(100%+10px)] sm:w-96 bg-white rounded-2xl border border-[#E5DACB] shadow-float z-50 overflow-hidden">
              <div class="px-4 py-3 bg-[#F3ECE1]/70 border-b border-[#E5DACB] flex items-center justify-between">
                <span class="font-bold text-sm text-[#3E2415]">Notifikasi Operasional</span>
                <span id="notifCountBadge" class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white text-[#B87A3D] border border-[#E5DACB]">0</span>
              </div>
              <div id="notifListContainer" class="max-h-72 overflow-y-auto divide-y divide-[#E5DACB]/60"></div>
            </div>
          </div>

          <!-- User Profile Dropdown -->
          <div class="relative pl-0.5 sm:pl-1">
            <button id="profileToggleBtn" onclick="window.KlassiekApp?.toggleDropdown('profileDropdown')" class="flex items-center gap-2 rounded-xl px-1 sm:px-2 py-1 hover:bg-[#F3ECE1] transition-colors focus:outline-none">
              <div id="headerAvatarCircle" class="w-8 h-8 rounded-full bg-[#3E2415] text-[#FAF6F0] font-bold text-xs flex items-center justify-center border border-[#B87A3D]">KL</div>
              <div class="hidden md:block text-left leading-tight">
                <p id="headerUserName" class="text-xs font-bold text-[#3E2415] truncate max-w-[120px]">Pengguna</p>
                <p id="headerUserRole" class="text-[10.5px] font-semibold text-[#B87A3D] uppercase">Role</p>
              </div>
              <i data-lucide="chevron-down" class="w-3.5 h-3.5 text-[#6E5849] hidden md:block"></i>
            </button>

            <div id="profileDropdown" class="dropdown-panel hidden absolute right-0 top-[calc(100%+10px)] w-60 max-w-[calc(100vw-1.5rem)] bg-white rounded-2xl border border-[#E5DACB] shadow-float z-50 overflow-hidden">
              <div class="px-4 py-3 bg-[#F3ECE1]/60 border-b border-[#E5DACB]">
                <p id="dropdownUserName" class="font-bold text-sm text-[#3E2415]">Pengguna</p>
                <p id="dropdownUserEmail" class="text-xs text-[#6E5849]">email@klassiek.id</p>
                <span id="dropdownUserRoleBadge" class="inline-flex items-center gap-1 mt-1.5 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-[#B87A3D]/15 text-[#9E652E]">Role</span>
              </div>
              <div class="p-1.5 space-y-0.5">
                <button onclick="window.KlassiekApp?.closeAllDropdowns(); window.KlassiekApp?.navigateTo('shift')" class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#3E2415] hover:bg-[#F3ECE1] transition-colors">
                  <i data-lucide="clock" class="w-3.5 h-3.5 text-[#B87A3D]"></i> Buka / Tutup Shift
                </button>
                <button onclick="window.KlassiekApp?.closeAllDropdowns(); window.KlassiekApp?.triggerManualSync()" class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#3E2415] hover:bg-[#F3ECE1] transition-colors">
                  <i data-lucide="refresh-cw" class="w-3.5 h-3.5 text-[#6E5849]"></i> Sinkronkan Data PWA
                </button>
              </div>
              <div class="p-1.5 border-t border-[#E5DACB]">
                <button onclick="window.KlassiekApp?.logout()" class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] transition-colors">
                  <i data-lucide="log-out" class="w-3.5 h-3.5"></i> Keluar (Logout)
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      <!-- Scrollable Main Workspace Container -->
      <main id="mainContent" class="flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-4 lg:px-1 pt-3.5 sm:pt-4 pb-8 lg:pb-6 space-y-4 sm:space-y-5">
        <!-- Views rendered dynamically -->
      </main>

      <footer class="shrink-0 px-3 sm:px-4 lg:px-1 py-1.5 border-t border-[#E5DACB]/70 flex flex-wrap items-center justify-between gap-1 text-[10.5px] sm:text-[11px] text-[#6E5849] print:hidden">
        <span>&copy; {{ date('Y') }} Klassiek POS</span>
        <span>
          Developed by
          <a href="https://rohmadaditya.my.id" target="_blank" rel="noopener noreferrer" class="font-semibold text-[#3E2415] hover:text-[#B87A3D] underline decoration-[#B87A3D]/50 underline-offset-2 transition-colors">
            rohmadaditya.my.id
          </a>
        </span>
      </footer>
    </div>

    <!-- ==================== MOBILE BOTTOM NAVIGATION (< lg) ==================== -->
    <nav id="mobileBottomNav" aria-label="Navigasi utama mobile" class="fixed bottom-0 inset-x-0 z-30 lg:hidden print:hidden bg-white/95 backdrop-blur-md border-t border-[#E5DACB] shadow-[0_-6px_24px_rgba(42,23,13,0.10)] pb-[env(safe-area-inset-bottom)]">
      <div class="grid grid-cols-5 items-end h-[64px] max-w-xl mx-auto px-1">
        <button type="button" data-bottom-nav-id="dashboard" onclick="window.KlassiekApp?.navigateTo('dashboard')" class="bottom-nav-item relative h-full flex flex-col items-center justify-center gap-1 px-1 text-[#6E5849] hover:text-[#3E2415] transition-colors focus:outline-none">
          <span class="bottom-nav-indicator absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-b-full bg-[#B87A3D] opacity-0 transition-opacity"></span>
          <i data-lucide="layout-grid" class="w-[19px] h-[19px] shrink-0 transition-colors"></i>
          <span class="bottom-nav-label text-[10.5px] font-medium leading-none truncate max-w-full">Beranda</span>
        </button>

        <button type="button" data-bottom-nav-id="history" onclick="window.KlassiekApp?.navigateTo('history')" class="bottom-nav-item relative h-full flex flex-col items-center justify-center gap-1 px-1 text-[#6E5849] hover:text-[#3E2415] transition-colors focus:outline-none">
          <span class="bottom-nav-indicator absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-b-full bg-[#B87A3D] opacity-0 transition-opacity"></span>
          <i data-lucide="receipt-text" class="w-[19px] h-[19px] shrink-0 transition-colors"></i>
          <span class="bottom-nav-label text-[10.5px] font-medium leading-none truncate max-w-full">Riwayat</span>
        </button>

        <button type="button" data-bottom-nav-id="pos" onclick="window.KlassiekApp?.navigateTo('pos')" class="bottom-nav-item bottom-nav-pos group relative h-full flex flex-col items-center justify-end pb-1.5 px-1 text-[#3E2415] transition-all focus:outline-none" aria-label="Buka Kasir POS">
          <span class="bottom-nav-pos-fab absolute -top-[22px] left-1/2 -translate-x-1/2 w-[56px] h-[56px] rounded-full bg-gradient-to-br from-[#D49552] via-[#B87A3D] to-[#8C5220] text-white ring-4 ring-white border-2 border-[#FAF6F0]/80 shadow-[0_8px_22px_-2px_rgba(184,122,61,0.62),0_3px_8px_rgba(42,23,13,0.26)] flex items-center justify-center group-active:scale-95 transition-all duration-150">
            <i data-lucide="shopping-bag" class="w-6 h-6 stroke-[2.2]"></i>
          </span>
          <span class="bottom-nav-pos-label text-[10.5px] font-extrabold tracking-wide leading-none text-[#3E2415]">POS</span>
        </button>

        <button type="button" data-bottom-nav-id="master-products" onclick="window.KlassiekApp?.navigateTo('master-products')" class="bottom-nav-item relative h-full flex flex-col items-center justify-center gap-1 px-1 text-[#6E5849] hover:text-[#3E2415] transition-colors focus:outline-none">
          <span class="bottom-nav-indicator absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-b-full bg-[#B87A3D] opacity-0 transition-opacity"></span>
          <i data-lucide="coffee" class="w-[19px] h-[19px] shrink-0 transition-colors"></i>
          <span class="bottom-nav-label text-[10.5px] font-medium leading-none truncate max-w-full">Produk</span>
        </button>

        <button type="button" data-bottom-nav-id="reports" onclick="window.KlassiekApp?.navigateTo('reports')" class="bottom-nav-item relative h-full flex flex-col items-center justify-center gap-1 px-1 text-[#6E5849] hover:text-[#3E2415] transition-colors focus:outline-none">
          <span class="bottom-nav-indicator absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-b-full bg-[#B87A3D] opacity-0 transition-opacity"></span>
          <i data-lucide="bar-chart-3" class="w-[19px] h-[19px] shrink-0 transition-colors"></i>
          <span class="bottom-nav-label text-[10.5px] font-medium leading-none truncate max-w-full">Laporan</span>
        </button>
      </div>
    </nav>
  </div>

  <!-- UNIVERSAL MODAL CONTAINER -->
  <div id="modalRoot" class="fixed inset-0 z-50 hidden items-center justify-center p-2.5 sm:p-4">
    <div onclick="window.KlassiekApp?.closeModal()" class="absolute inset-0 bg-[#2A170D]/55 backdrop-blur-[2px]"></div>
    <div id="modalDialog" class="relative w-full max-w-lg bg-white rounded-2xl border border-[#E5DACB] shadow-float overflow-hidden animate-modal max-h-[92dvh] sm:max-h-[90vh] flex flex-col"></div>
  </div>

  <!-- SLIDE-OVER DETAIL DRAWER -->
  <div id="drawerRoot" class="fixed inset-0 z-50 hidden justify-end">
    <div onclick="window.KlassiekApp?.closeDrawer()" class="absolute inset-0 bg-[#2A170D]/45 backdrop-blur-[2px]"></div>
    <div id="drawerPanel" class="relative w-full max-w-md bg-white h-full shadow-float border-l border-[#E5DACB] flex flex-col animate-drawer"></div>
  </div>

  <!-- TOAST NOTIFICATION STACK -->
  <div id="toastStack" class="fixed bottom-[calc(94px+env(safe-area-inset-bottom))] lg:bottom-5 left-3 right-3 sm:left-auto sm:right-5 z-[70] flex flex-col gap-2.5 pointer-events-none sm:max-w-sm sm:w-full"></div>

  <!-- PWA UPDATE NOTIFICATION BANNER -->
  <div id="pwaUpdateBanner" class="hidden fixed bottom-[calc(94px+env(safe-area-inset-bottom))] lg:bottom-5 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-[80] bg-[#3E2415] text-[#FAF6F0] border border-[#B87A3D]/60 shadow-float rounded-2xl px-4 py-3 flex items-center gap-3 max-w-md w-auto">
    <span class="w-2.5 h-2.5 rounded-full bg-[#B87A3D] shrink-0"></span>
    <p class="text-xs font-medium flex-1">Versi baru aplikasi tersedia. Muat ulang untuk memperbarui.</p>
    <button id="pwaReloadBtn" type="button" class="px-3 py-1.5 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white text-xs font-semibold shrink-0 transition-colors">Muat ulang</button>
    <button id="pwaDismissUpdateBtn" type="button" aria-label="Tutup" class="p-1 text-[#E5DACB]/70 hover:text-white shrink-0">&times;</button>
  </div>

  <!-- HIDDEN 58MM PRINT TARGET (For Browser Print Fallback @media print) -->
  <div id="thermalPrintRoot" class="hidden"></div>

  <script>
    if ('serviceWorker' in navigator) {
      let waitingWorker = null;
      let refreshing = false;

      const showUpdateBanner = (worker) => {
        waitingWorker = worker;
        const banner = document.getElementById('pwaUpdateBanner');
        if (banner) banner.classList.remove('hidden');
      };

      document.getElementById('pwaReloadBtn')?.addEventListener('click', () => {
        if (waitingWorker) {
          waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        } else {
          window.location.reload();
        }
      });

      document.getElementById('pwaDismissUpdateBtn')?.addEventListener('click', () => {
        document.getElementById('pwaUpdateBanner')?.classList.add('hidden');
      });

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      window.addEventListener('load', async () => {
        try {
          const reg = await navigator.serviceWorker.register('/sw.js');

          if (reg.waiting && navigator.serviceWorker.controller) {
            showUpdateBanner(reg.waiting);
          }

          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                showUpdateBanner(installing);
              }
            });
          });

          // Periodically check for updates while online
          const checkUpdate = () => {
            if (navigator.onLine) reg.update().catch(() => {});
          };
          setInterval(checkUpdate, 30 * 60 * 1000);
          window.addEventListener('focus', checkUpdate);
        } catch (_) {}
      });
    }
  </script>
</body>
</html>
