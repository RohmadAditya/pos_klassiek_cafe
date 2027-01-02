<?php

namespace App\Services;

use App\Models\Setting;
use App\Models\User;
use Barryvdh\DomPDF\Facade\Pdf;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Cell\DataType;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\PageSetup;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ReportExportService
{
    public const ALLOWED_TYPES = [
        'profit-loss',
        'general-ledger',
        'cogs',
        'cash-flow',
        'sales-void',
        'warehouse',
    ];

    public const HPP_RESTRICTED_TYPES = [
        'profit-loss',
        'general-ledger',
        'cogs',
    ];

    public const DOWNLOAD_SECURITY_HEADERS = [
        'Cache-Control' => 'no-store, no-cache, must-revalidate, private, max-age=0',
        'Pragma' => 'no-cache',
        'X-Content-Type-Options' => 'nosniff',
    ];

    public function assertAuthorizedAndValid(string $type, ?User $user): void
    {
        if (! in_array($type, self::ALLOWED_TYPES, true)) {
            abort(404, 'Tipe laporan tidak dikenal.');
        }

        if (in_array($type, self::HPP_RESTRICTED_TYPES, true) && ! ($user instanceof User && $user->canSeeHpp())) {
            abort(403, '403 Forbidden: Laporan keuangan sensitif memerlukan izin special.see_hpp.');
        }
    }

    /**
     * Neutralize CSV/Excel formula injection payloads (CWE-1236).
     */
    public function sanitizeSpreadsheetValue(mixed $value): mixed
    {
        if (is_int($value) || is_float($value) || is_null($value)) {
            return $value;
        }

        $str = (string) $value;
        if ($str === '') {
            return $str;
        }

        $trimmedLeft = ltrim($str, " \t\r\n\0\x0B");
        $firstChar = $str[0];
        $trimmedFirst = $trimmedLeft !== '' ? $trimmedLeft[0] : '';

        if (
            in_array($firstChar, ['=', '+', '-', '@', "\t", "\r"], true)
            || in_array($trimmedFirst, ['=', '+', '-', '@'], true)
        ) {
            return "'" . $str;
        }

        return $str;
    }

    /**
     * Build a structured, format-agnostic dataset for CSV, Excel (.xlsx), and PDF exports.
     */
    public function buildDataset(string $type, Request $request, ReportService $reports): array
    {
        $user = $request->user();
        $this->assertAuthorizedAndValid($type, $user instanceof User ? $user : null);

        $canSeeHpp = $user instanceof User ? $user->canSeeHpp() : false;
        $start = $request->query('start_date');
        $end = $request->query('end_date');
        $settings = Setting::allAsMap();

        $cafeName = $settings['cafe_name'] ?? 'KLASSIEK POS';
        $cafeAddress = $settings['cafe_address'] ?? '';
        $cafePhone = $settings['cafe_phone'] ?? '';

        $formatDt = static function (?string $iso): string {
            if (! $iso) {
                return '-';
            }
            try {
                return \Carbon\Carbon::parse($iso)->format('d/m/Y H:i');
            } catch (\Throwable) {
                return $iso;
            }
        };

        $dataset = [
            'type' => $type,
            'cafe_name' => $cafeName,
            'cafe_address' => $cafeAddress,
            'cafe_phone' => $cafePhone,
            'generated_by' => $user?->name ?? 'Sistem',
            'generated_at' => now()->format('d/m/Y H:i'),
            'orientation' => 'landscape',
            'title' => 'Laporan Klassiek POS',
            'period' => trim(($start ?: 'Awal') . ' s/d ' . ($end ?: now()->toDateString())),
            'headers' => [],
            'rows' => [],
            'currency_cols' => [],
            'percent_cols' => [],
            'number_cols' => [],
            'highlight_rows' => [], // row index (0-based) => 'subtotal' | 'total' | 'negative'
            'extra_sections' => [], // optional secondary tables (e.g. opname sessions)
        ];

        if ($type === 'profit-loss') {
            $d = $reports->profitLoss($start, $end);
            $dataset['orientation'] = 'portrait';
            $dataset['title'] = 'Laporan Laba Rugi Usaha';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $dataset['headers'] = ['Komponen Laba Rugi', 'Nominal (Rp)', 'Rasio (%)'];
            $dataset['currency_cols'] = [1];
            $dataset['percent_cols'] = [2];
            $dataset['rows'] = [
                ['Pendapatan Penjualan Kotor', (float) $d['gross_sales'], ''],
                ['(-) Potongan Promo / Diskon', -((float) $d['promo_discounts']), ''],
                ['(-) Void Penjualan', -((float) $d['void_amount']), ''],
                ['Pendapatan Penjualan Bersih', (float) $d['net_sales'], 100.0],
                ['(-) Total HPP Terjual (Snapshot)', -((float) $d['total_cogs']), $d['net_sales'] > 0 ? round(($d['total_cogs'] / $d['net_sales']) * 100, 1) : 0.0],
                ['Laba Kotor (Gross Profit)', (float) $d['gross_profit'], (float) ($d['gross_margin_pct'] ?? 0)],
                ['(+) Pendapatan Lain-Lain', (float) $d['other_income'], ''],
                ['(-) Beban Operasional Petty Cash', -((float) $d['petty_cash_expenses']), ''],
                ['(-) Beban Utilitas, Gaji & Umum', -((float) $d['utility_salary_rent']), ''],
                ['(-/+) Selisih Kas Shift & Stok Opname', -((float) $d['inventory_and_shift_variance']), ''],
                ['Total Beban Operasional', -((float) $d['total_operating_expenses']), (float) ($d['expense_ratio_pct'] ?? 0)],
                ['Laba Bersih Operasional', (float) $d['net_operating_profit'], (float) ($d['net_margin_pct'] ?? 0)],
            ];
            if (($d['tax_collected'] ?? 0) > 0) {
                $dataset['rows'][] = ['Info: Termasuk Pajak PB1 Terkumpul', (float) $d['tax_collected'], ''];
            }
            $dataset['highlight_rows'] = [
                3 => 'subtotal',
                5 => 'subtotal',
                10 => 'subtotal',
                11 => 'total',
            ];
        } elseif ($type === 'general-ledger') {
            $coaId = $request->query('coa_id') ? (int) $request->query('coa_id') : null;
            $d = $reports->generalLedger($start, $end, $coaId);
            $dataset['title'] = 'Laporan Buku Besar (General Ledger)';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $dataset['headers'] = ['Tanggal', 'No. Referensi', 'Akun COA', 'Keterangan', 'Debit (Rp)', 'Kredit (Rp)', 'Saldo Berjalan (Rp)'];
            $dataset['currency_cols'] = [4, 5, 6];
            if ($coaId) {
                $dataset['rows'][] = ['-', 'SALDO AWAL', '-', 'Saldo sebelum periode', '', '', (float) ($d['opening_balance'] ?? 0)];
                $dataset['highlight_rows'][0] = 'subtotal';
            }
            foreach ($d['entries'] as $row) {
                $dataset['rows'][] = [
                    $formatDt($row['entry_date']),
                    $row['reference_no'],
                    $row['account_name'],
                    $row['description'],
                    (float) $row['debit'],
                    (float) $row['credit'],
                    (float) $row['running_balance'],
                ];
            }
            $totalIdx = count($dataset['rows']);
            $dataset['rows'][] = [
                '',
                'TOTAL PERIODE',
                '',
                '',
                (float) ($d['total_debit'] ?? 0),
                (float) ($d['total_credit'] ?? 0),
                (float) ($d['closing_balance'] ?? 0),
            ];
            $dataset['highlight_rows'][$totalIdx] = 'total';
        } elseif ($type === 'sales-void') {
            $pmId = $request->query('payment_method_id') ? (int) $request->query('payment_method_id') : null;
            $userId = $request->query('user_id') ? (int) $request->query('user_id') : null;
            $orderType = $request->query('order_type') ?: null;
            $d = $reports->salesAndVoid($start, $end, $canSeeHpp, $pmId, $userId, $orderType);
            $dataset['title'] = 'Laporan Penjualan & Audit Void';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $headers = ['Invoice', 'Tanggal', 'Tipe', 'Meja', 'Pelanggan', 'Kasir', 'Metode', 'Total (Rp)', 'Status', 'Waktu Void', 'Otorisasi PIN', 'Alasan Void'];
            $currencyCols = [7];
            if ($canSeeHpp) {
                $headers[] = 'Total HPP (Rp)';
                $headers[] = 'Laba Kotor (Rp)';
                $currencyCols[] = 12;
                $currencyCols[] = 13;
            }
            $dataset['headers'] = $headers;
            $dataset['currency_cols'] = $currencyCols;

            $sumTotal = 0.0;
            $sumHpp = 0.0;
            $sumProfit = 0.0;

            foreach (array_merge($d['sales'], $d['voids']) as $row) {
                $isVoid = $row['status'] === 'void';
                $line = [
                    $row['invoice_no'],
                    $formatDt($row['created_at']),
                    $row['order_type'] === 'takeaway' ? 'Takeaway' : 'Dine-In',
                    $row['table_no'] ?? '-',
                    $row['customer_name'] ?? '-',
                    $row['cashier'] ?? '-',
                    $row['payment_method'] ?? '-',
                    (float) $row['grand_total'],
                    strtoupper((string) $row['status']),
                    $isVoid ? $formatDt($row['voided_at'] ?? null) : '-',
                    $isVoid ? ($row['void_authorized_by'] ?? '-') : '-',
                    $isVoid ? ($row['void_reason'] ?? '-') : '-',
                ];
                if (! $isVoid) {
                    $sumTotal += (float) $row['grand_total'];
                }
                if ($canSeeHpp) {
                    $hpp = (float) ($row['total_hpp'] ?? 0);
                    $profit = (float) ($row['gross_profit'] ?? 0);
                    $line[] = $hpp;
                    $line[] = $profit;
                    if (! $isVoid) {
                        $sumHpp += $hpp;
                        $sumProfit += $profit;
                    }
                }
                $dataset['rows'][] = $line;
            }

            $totalRow = ['TOTAL (NON-VOID)', '', '', '', '', '', '', $sumTotal, '', '', '', ''];
            if ($canSeeHpp) {
                $totalRow[] = $sumHpp;
                $totalRow[] = $sumProfit;
            }
            $totalIndex = count($dataset['rows']);
            $dataset['rows'][] = $totalRow;
            $dataset['highlight_rows'][$totalIndex] = 'total';
        } elseif ($type === 'warehouse') {
            $d = $reports->warehouseReport($start, $end);
            $dataset['title'] = 'Laporan Mutasi & Opname Gudang';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $dataset['headers'] = ['Kode', 'Bahan Baku', 'Satuan', 'Stok Awal', 'Input Stok Awal', 'Masuk', 'Keluar (POS)', 'Keluar (Manual)', 'Opname', 'Stok Akhir', 'Harga Beli (Rp)', 'Nilai Aset (Rp)'];
            $dataset['number_cols'] = [3, 4, 5, 6, 7, 8, 9];
            $dataset['currency_cols'] = [10, 11];
            $totalAsset = 0.0;
            foreach ($d['items'] as $row) {
                $asset = (float) $row['asset_value'];
                $totalAsset += $asset;
                $dataset['rows'][] = [
                    $row['code'],
                    $row['name'],
                    $row['unit'],
                    (float) $row['start_stock'],
                    (float) ($row['opening_stock'] ?? 0),
                    (float) $row['stock_in'],
                    (float) ($row['stock_out_pos'] ?? 0),
                    (float) ($row['stock_out_manual'] ?? 0),
                    (float) $row['opname_adjustment'],
                    (float) ($row['end_stock'] ?? $row['current_stock']),
                    (float) $row['last_buy_price'],
                    $asset,
                ];
            }
            $totalIndex = count($dataset['rows']);
            $dataset['rows'][] = ['TOTAL NILAI ASET', '', '', '', '', '', '', '', '', '', '', $totalAsset];
            $dataset['highlight_rows'][$totalIndex] = 'total';

            if (! empty($d['opnames'])) {
                $opRows = [];
                foreach ($d['opnames'] as $op) {
                    $opRows[] = [
                        $op['opname_no'],
                        $op['opname_date'] ?? '-',
                        strtoupper((string) $op['status']),
                        $op['user_name'] ?? '-',
                        $op['approved_by_name'] ?? '-',
                        (float) ($op['total_variance_value'] ?? 0),
                        $op['notes'] ?? '-',
                    ];
                }
                $dataset['extra_sections'][] = [
                    'title' => 'Riwayat Sesi Stok Opname',
                    'headers' => ['No. Opname', 'Tanggal', 'Status', 'Petugas', 'Disetujui Oleh', 'Nilai Selisih (Rp)', 'Catatan'],
                    'currency_cols' => [5],
                    'rows' => $opRows,
                ];
            }
        } elseif ($type === 'cogs') {
            $categoryId = $request->query('category_id') ? (int) $request->query('category_id') : null;
            $d = $reports->cogsAnalysis($start, $end, $categoryId, $request->query('search'));
            $dataset['title'] = 'Laporan Modal Menu (HPP) & Margin Keuntungan';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $dataset['headers'] = ['Produk', 'Kategori', 'Qty Terjual', 'HPP Satuan (Rp)', 'Total HPP (Rp)', 'Total Penjualan (Rp)', 'Laba Kotor (Rp)', 'Margin (%)', 'Kontribusi (%)'];
            $dataset['number_cols'] = [2];
            $dataset['currency_cols'] = [3, 4, 5, 6];
            $dataset['percent_cols'] = [7, 8];

            $sumQty = 0;
            $sumHpp = 0.0;
            $sumSales = 0.0;
            $sumProfit = 0.0;

            foreach ($d['items'] as $row) {
                $sumQty += (int) $row['qty_sold'];
                $sumHpp += (float) $row['total_hpp'];
                $sumSales += (float) $row['total_sales'];
                $sumProfit += (float) $row['gross_profit'];
                $dataset['rows'][] = [
                    $row['product_name'],
                    $row['category_name'],
                    (int) $row['qty_sold'],
                    (float) $row['unit_hpp_snapshot'],
                    (float) $row['total_hpp'],
                    (float) $row['total_sales'],
                    (float) $row['gross_profit'],
                    round((float) $row['gross_margin_pct'], 1),
                    round((float) ($row['revenue_share_pct'] ?? 0), 1),
                ];
            }

            $avgMargin = $sumSales > 0 ? round(($sumProfit / $sumSales) * 100, 1) : 0.0;
            $totalIndex = count($dataset['rows']);
            $dataset['rows'][] = ['TOTAL', '', $sumQty, '', $sumHpp, $sumSales, $sumProfit, $avgMargin, 100.0];
            $dataset['highlight_rows'][$totalIndex] = 'total';
        } else {
            $d = $reports->cashFlow($start, $end, $canSeeHpp ? 'owner' : 'spv');
            $dataset['orientation'] = 'portrait';
            $dataset['title'] = 'Laporan Arus Kas (Cash Flow)';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $dataset['headers'] = ['Kanal', 'Keterangan', 'Nominal (Rp)'];
            $dataset['currency_cols'] = [2];
            $dataset['rows'][] = ['Kas Laci', 'Penjualan POS Tunai', (float) $d['drawer_channel']['sales_in']];
            $dataset['rows'][] = ['Kas Laci', 'Pemasukan Non-Kasir ke Laci', (float) ($d['drawer_channel']['non_cashier_in'] ?? 0)];
            $dataset['rows'][] = ['Kas Laci', 'Pembelian / Petty Cash Laci', -((float) $d['drawer_channel']['purchases_out'])];
            $dataset['rows'][] = ['Kas Laci', 'Pengeluaran Non-Kasir dari Laci', -((float) ($d['drawer_channel']['non_cashier_out'] ?? 0))];
            if (isset($d['drawer_channel']['net'])) {
                $idx = count($dataset['rows']);
                $dataset['rows'][] = ['Kas Laci', 'Arus Kas Bersih Laci', (float) $d['drawer_channel']['net']];
                $dataset['highlight_rows'][$idx] = 'subtotal';
            }
            if (isset($d['non_cash_channel'])) {
                $dataset['rows'][] = ['Non-Tunai / Bank', 'Penjualan POS Non-Tunai', (float) $d['non_cash_channel']['sales_in']];
                $dataset['rows'][] = ['Non-Tunai / Bank', 'Pemasukan Non-Kasir ke Bank / Brankas', (float) ($d['non_cash_channel']['non_cashier_in'] ?? 0)];
                $dataset['rows'][] = ['Non-Tunai / Bank', 'Pembelian Transfer/Pusat', -((float) $d['non_cash_channel']['purchases_out'])];
                $dataset['rows'][] = ['Non-Tunai / Bank', 'Pengeluaran Non-Kasir (Gaji, Utilitas, Prive)', -((float) ($d['non_cash_channel']['non_cashier_out'] ?? 0))];
                $idx = count($dataset['rows']);
                $dataset['rows'][] = ['Non-Tunai / Bank', 'Arus Kas Bersih Bank / Brankas', (float) $d['non_cash_channel']['net']];
                $dataset['highlight_rows'][$idx] = 'subtotal';
            } elseif (isset($d['non_cash_sales_in'])) {
                $dataset['rows'][] = ['Non-Tunai (Info SPV)', 'Penjualan QRIS / Debit / Transfer', (float) $d['non_cash_sales_in']];
            }
            if (isset($d['net_cash_flow'])) {
                $totalIndex = count($dataset['rows']);
                $dataset['rows'][] = ['TOTAL', 'Arus Kas Bersih Keseluruhan', (float) $d['net_cash_flow']];
                $dataset['highlight_rows'][$totalIndex] = 'total';
            }

            if (! empty($d['transfers'])) {
                $trRows = [];
                foreach ($d['transfers'] as $tr) {
                    $trRows[] = [
                        $tr['trx_no'],
                        $formatDt($tr['trx_date'] ?? null),
                        $tr['from'] ?? '-',
                        $tr['to'] ?? '-',
                        $tr['description'] ?? '-',
                        (float) ($tr['amount'] ?? 0),
                    ];
                }
                $dataset['extra_sections'][] = [
                    'title' => 'Pindah Dana / Setor Kas ke Bank (Internal)',
                    'headers' => ['No. Mutasi', 'Tanggal', 'Dari', 'Tujuan', 'Keterangan', 'Nominal (Rp)'],
                    'currency_cols' => [5],
                    'rows' => $trRows,
                ];
            }
        }

        return $dataset;
    }

    /**
     * Stream a formatted Excel (.xlsx) download using PhpSpreadsheet.
     */
    public function toExcelResponse(array $dataset, string $filename): StreamedResponse
    {
        $spreadsheet = new Spreadsheet();
        $sheet = $spreadsheet->getActiveSheet();
        $sheet->setTitle(mb_substr($dataset['type'], 0, 28));

        $writeCell = function ($targetSheet, string $cell, mixed $val): void {
            if (is_int($val) || is_float($val)) {
                $targetSheet->setCellValueExplicit($cell, $val, DataType::TYPE_NUMERIC);
            } else {
                $targetSheet->setCellValueExplicit(
                    $cell,
                    (string) $this->sanitizeSpreadsheetValue($val),
                    DataType::TYPE_STRING
                );
            }
        };

        $colCount = max(1, count($dataset['headers']));
        $lastCol = Coordinate::stringFromColumnIndex($colCount);

        // Brand title banner
        $sheet->mergeCells("A1:{$lastCol}1");
        $writeCell($sheet, 'A1', strtoupper($dataset['cafe_name']) . ' — ' . $dataset['title']);
        $sheet->getStyle("A1:{$lastCol}1")->applyFromArray([
            'font' => ['bold' => true, 'size' => 14, 'color' => ['rgb' => 'FAF6F0']],
            'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => '3E2415']],
            'alignment' => ['vertical' => Alignment::VERTICAL_CENTER, 'horizontal' => Alignment::HORIZONTAL_LEFT],
        ]);
        $sheet->getRowDimension(1)->setRowHeight(28);

        // Period & generated metadata
        $sheet->mergeCells("A2:{$lastCol}2");
        $writeCell($sheet, 'A2', "Periode: {$dataset['period']}   |   Dicetak oleh: {$dataset['generated_by']}   |   Waktu: {$dataset['generated_at']}");
        $sheet->getStyle("A2:{$lastCol}2")->applyFromArray([
            'font' => ['size' => 9.5, 'color' => ['rgb' => '6E5849']],
            'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => 'FAF6F0']],
            'alignment' => ['vertical' => Alignment::VERTICAL_CENTER],
        ]);
        $sheet->getRowDimension(2)->setRowHeight(20);

        // Table headers (row 4)
        $headerRow = 4;
        foreach ($dataset['headers'] as $idx => $label) {
            $col = Coordinate::stringFromColumnIndex($idx + 1);
            $writeCell($sheet, "{$col}{$headerRow}", $label);
        }
        $sheet->getStyle("A{$headerRow}:{$lastCol}{$headerRow}")->applyFromArray([
            'font' => ['bold' => true, 'size' => 10, 'color' => ['rgb' => '3E2415']],
            'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => 'F3ECE1']],
            'alignment' => ['vertical' => Alignment::VERTICAL_CENTER],
            'borders' => ['allBorders' => ['borderStyle' => Border::BORDER_THIN, 'color' => ['rgb' => 'E5DACB']]],
        ]);
        $sheet->getRowDimension($headerRow)->setRowHeight(22);

        $currencySet = array_flip($dataset['currency_cols']);
        $percentSet = array_flip($dataset['percent_cols']);
        $numberSet = array_flip($dataset['number_cols'] ?? []);

        // Data rows
        $rowNum = $headerRow + 1;
        foreach ($dataset['rows'] as $rowIdx => $values) {
            foreach ($values as $colIdx => $val) {
                $col = Coordinate::stringFromColumnIndex($colIdx + 1);
                $cell = "{$col}{$rowNum}";
                $writeCell($sheet, $cell, $val);

                if (isset($currencySet[$colIdx]) && is_numeric($val)) {
                    $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('#,##0;(#,##0);"-"');
                    $sheet->getStyle($cell)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);
                } elseif (isset($percentSet[$colIdx]) && is_numeric($val)) {
                    $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('0.0"%"');
                    $sheet->getStyle($cell)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);
                } elseif (isset($numberSet[$colIdx]) && is_numeric($val)) {
                    $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('#,##0.###');
                    $sheet->getStyle($cell)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);
                }
            }

            $highlight = $dataset['highlight_rows'][$rowIdx] ?? null;
            if ($highlight === 'total') {
                $sheet->getStyle("A{$rowNum}:{$lastCol}{$rowNum}")->applyFromArray([
                    'font' => ['bold' => true, 'color' => ['rgb' => 'FAF6F0']],
                    'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => '3E2415']],
                ]);
                $sheet->getRowDimension($rowNum)->setRowHeight(22);
            } elseif ($highlight === 'subtotal') {
                $sheet->getStyle("A{$rowNum}:{$lastCol}{$rowNum}")->applyFromArray([
                    'font' => ['bold' => true, 'color' => ['rgb' => '3E2415']],
                    'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => 'F3ECE1']],
                ]);
            } elseif ($rowIdx % 2 === 1) {
                $sheet->getStyle("A{$rowNum}:{$lastCol}{$rowNum}")->getFill()
                    ->setFillType(Fill::FILL_SOLID)
                    ->getStartColor()->setRGB('FAF6F0');
            }

            $sheet->getStyle("A{$rowNum}:{$lastCol}{$rowNum}")->getBorders()->getAllBorders()
                ->setBorderStyle(Border::BORDER_THIN)
                ->getColor()->setRGB('E5DACB');

            $rowNum++;
        }

        // Secondary tables (e.g. Stock Opname sessions, internal transfers)
        foreach ($dataset['extra_sections'] ?? [] as $section) {
            $rowNum += 1;
            $secColCount = max(1, count($section['headers']));
            $secLastCol = Coordinate::stringFromColumnIndex($secColCount);
            $sheet->mergeCells("A{$rowNum}:{$secLastCol}{$rowNum}");
            $writeCell($sheet, "A{$rowNum}", $section['title']);
            $sheet->getStyle("A{$rowNum}:{$secLastCol}{$rowNum}")->applyFromArray([
                'font' => ['bold' => true, 'size' => 11, 'color' => ['rgb' => '3E2415']],
                'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => 'E5DACB']],
            ]);
            $sheet->getRowDimension($rowNum)->setRowHeight(22);
            $rowNum++;

            foreach ($section['headers'] as $idx => $label) {
                $col = Coordinate::stringFromColumnIndex($idx + 1);
                $writeCell($sheet, "{$col}{$rowNum}", $label);
            }
            $sheet->getStyle("A{$rowNum}:{$secLastCol}{$rowNum}")->applyFromArray([
                'font' => ['bold' => true, 'size' => 9.5, 'color' => ['rgb' => '3E2415']],
                'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => 'F3ECE1']],
                'borders' => ['allBorders' => ['borderStyle' => Border::BORDER_THIN, 'color' => ['rgb' => 'E5DACB']]],
            ]);
            $rowNum++;

            $secCurrencySet = array_flip($section['currency_cols'] ?? []);
            foreach ($section['rows'] as $values) {
                foreach ($values as $colIdx => $val) {
                    $col = Coordinate::stringFromColumnIndex($colIdx + 1);
                    $cell = "{$col}{$rowNum}";
                    $writeCell($sheet, $cell, $val);
                    if (isset($secCurrencySet[$colIdx]) && is_numeric($val)) {
                        $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('#,##0;(#,##0);"-"');
                        $sheet->getStyle($cell)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);
                    }
                }
                $sheet->getStyle("A{$rowNum}:{$secLastCol}{$rowNum}")->getBorders()->getAllBorders()
                    ->setBorderStyle(Border::BORDER_THIN)
                    ->getColor()->setRGB('E5DACB');
                $rowNum++;
            }
        }

        // Auto-size columns
        $maxColCount = $colCount;
        foreach ($dataset['extra_sections'] ?? [] as $section) {
            $maxColCount = max($maxColCount, count($section['headers']));
        }
        for ($i = 1; $i <= $maxColCount; $i++) {
            $col = Coordinate::stringFromColumnIndex($i);
            $sheet->getColumnDimension($col)->setAutoSize(true);
        }

        // Freeze header & print layout
        $sheet->freezePane('A5');
        $sheet->getPageSetup()
            ->setOrientation($dataset['orientation'] === 'portrait' ? PageSetup::ORIENTATION_PORTRAIT : PageSetup::ORIENTATION_LANDSCAPE)
            ->setPaperSize(PageSetup::PAPERSIZE_A4)
            ->setFitToWidth(1)
            ->setFitToHeight(0);

        return response()->streamDownload(function () use ($spreadsheet) {
            $writer = new Xlsx($spreadsheet);
            $writer->setPreCalculateFormulas(false);
            $writer->save('php://output');
        }, $filename, array_merge(
            ['Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
            self::DOWNLOAD_SECURITY_HEADERS
        ));
    }

    /**
     * Render a print-ready PDF download using DomPDF.
     */
    public function toPdfResponse(array $dataset, string $filename): Response
    {
        $pdf = Pdf::loadView('reports.export-pdf', ['dataset' => $dataset])
            ->setPaper('a4', $dataset['orientation'] === 'portrait' ? 'portrait' : 'landscape');

        return $pdf->download($filename)->withHeaders(self::DOWNLOAD_SECURITY_HEADERS);
    }
}
