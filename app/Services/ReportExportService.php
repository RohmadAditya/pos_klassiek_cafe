<?php

namespace App\Services;

use App\Models\Setting;
use App\Models\User;
use Barryvdh\DomPDF\Facade\Pdf;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\PageSetup;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ReportExportService
{
    /**
     * Build a structured, format-agnostic dataset for CSV, Excel (.xlsx), and PDF exports.
     */
    public function buildDataset(string $type, Request $request, ReportService $reports): array
    {
        $user = $request->user();
        $canSeeHpp = $user instanceof User ? $user->canSeeHpp() : false;
        $start = $request->query('start_date');
        $end = $request->query('end_date');
        $settings = Setting::allAsMap();

        $cafeName = $settings['cafe_name'] ?? 'KLASSIEK POS';
        $cafeAddress = $settings['cafe_address'] ?? '';
        $cafePhone = $settings['cafe_phone'] ?? '';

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
            'highlight_rows' => [], // row index (0-based) => 'subtotal' | 'total' | 'negative'
        ];

        if ($type === 'profit-loss') {
            $d = $reports->profitLoss($start, $end);
            $dataset['orientation'] = 'portrait';
            $dataset['title'] = 'Laporan Laba Rugi Usaha';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $dataset['headers'] = ['Komponen Laba Rugi', 'Nominal (Rp)'];
            $dataset['currency_cols'] = [1];
            $dataset['rows'] = [
                ['Pendapatan Penjualan Kotor', (float) $d['gross_sales']],
                ['(-) Potongan Promo / Diskon', -((float) $d['promo_discounts'])],
                ['(-) Void Penjualan', -((float) $d['void_amount'])],
                ['Pendapatan Penjualan Bersih', (float) $d['net_sales']],
                ['(-) Total HPP Terjual (Snapshot)', -((float) $d['total_cogs'])],
                ['Laba Kotor (Gross Profit)', (float) $d['gross_profit']],
                ['(+) Pendapatan Lain-Lain', (float) $d['other_income']],
                ['(-) Beban Operasional Petty Cash', -((float) $d['petty_cash_expenses'])],
                ['(-) Beban Utilitas, Gaji & Umum', -((float) $d['utility_salary_rent'])],
                ['(-/+) Selisih Kas Shift & Stok Opname', -((float) $d['inventory_and_shift_variance'])],
                ['Laba Bersih Operasional', (float) $d['net_operating_profit']],
            ];
            $dataset['highlight_rows'] = [
                3 => 'subtotal',
                5 => 'subtotal',
                10 => 'total',
            ];
        } elseif ($type === 'general-ledger') {
            $coaId = $request->query('coa_id') ? (int) $request->query('coa_id') : null;
            $d = $reports->generalLedger($start, $end, $coaId);
            $dataset['title'] = 'Laporan Buku Besar (General Ledger)';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $dataset['headers'] = ['Tanggal', 'No. Referensi', 'Akun COA', 'Keterangan', 'Debit (Rp)', 'Kredit (Rp)', 'Saldo Berjalan (Rp)'];
            $dataset['currency_cols'] = [4, 5, 6];
            foreach ($d['entries'] as $row) {
                $dataset['rows'][] = [
                    $row['entry_date'],
                    $row['reference_no'],
                    $row['account_name'],
                    $row['description'],
                    (float) $row['debit'],
                    (float) $row['credit'],
                    (float) $row['running_balance'],
                ];
            }
        } elseif ($type === 'sales-void') {
            $d = $reports->salesAndVoid($start, $end, $canSeeHpp);
            $dataset['title'] = 'Laporan Penjualan & Audit Void';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $headers = ['Invoice', 'Tanggal', 'Tipe', 'Meja', 'Pelanggan', 'Kasir', 'Metode', 'Total (Rp)', 'Status'];
            $currencyCols = [7];
            if ($canSeeHpp) {
                $headers[] = 'Total HPP (Rp)';
                $headers[] = 'Laba Kotor (Rp)';
                $currencyCols[] = 9;
                $currencyCols[] = 10;
            }
            $dataset['headers'] = $headers;
            $dataset['currency_cols'] = $currencyCols;

            $sumTotal = 0.0;
            $sumHpp = 0.0;
            $sumProfit = 0.0;

            foreach (array_merge($d['sales'], $d['voids']) as $row) {
                $line = [
                    $row['invoice_no'],
                    $row['created_at'],
                    $row['order_type'],
                    $row['table_no'] ?? '-',
                    $row['customer_name'] ?? '-',
                    $row['cashier'] ?? '-',
                    $row['payment_method'] ?? '-',
                    (float) $row['grand_total'],
                    strtoupper((string) $row['status']),
                ];
                if ($row['status'] !== 'void') {
                    $sumTotal += (float) $row['grand_total'];
                }
                if ($canSeeHpp) {
                    $hpp = (float) ($row['total_hpp'] ?? 0);
                    $profit = (float) ($row['gross_profit'] ?? 0);
                    $line[] = $hpp;
                    $line[] = $profit;
                    if ($row['status'] !== 'void') {
                        $sumHpp += $hpp;
                        $sumProfit += $profit;
                    }
                }
                $dataset['rows'][] = $line;
            }

            $totalRow = ['TOTAL (NON-VOID)', '', '', '', '', '', '', $sumTotal, ''];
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
            $dataset['headers'] = ['Kode', 'Bahan Baku', 'Satuan', 'Stok Awal', 'Stock In', 'Stock Out', 'Opname', 'Stok Akhir', 'Harga Beli (Rp)', 'Nilai Aset (Rp)'];
            $dataset['currency_cols'] = [8, 9];
            $totalAsset = 0.0;
            foreach ($d['items'] as $row) {
                $asset = (float) $row['asset_value'];
                $totalAsset += $asset;
                $dataset['rows'][] = [
                    $row['code'],
                    $row['name'],
                    $row['unit'],
                    (float) $row['start_stock'],
                    (float) $row['stock_in'],
                    (float) $row['stock_out'],
                    (float) $row['opname_adjustment'],
                    (float) $row['current_stock'],
                    (float) $row['last_buy_price'],
                    $asset,
                ];
            }
            $totalIndex = count($dataset['rows']);
            $dataset['rows'][] = ['TOTAL NILAI ASET', '', '', '', '', '', '', '', '', $totalAsset];
            $dataset['highlight_rows'][$totalIndex] = 'total';
        } elseif ($type === 'cogs') {
            $categoryId = $request->query('category_id') ? (int) $request->query('category_id') : null;
            $d = $reports->cogsAnalysis($start, $end, $categoryId, $request->query('search'));
            $dataset['title'] = 'Laporan Modal Menu (HPP) & Margin Keuntungan';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $dataset['headers'] = ['Produk', 'Kategori', 'Qty Terjual', 'HPP Satuan (Rp)', 'Total HPP (Rp)', 'Total Penjualan (Rp)', 'Laba Kotor (Rp)', 'Margin (%)'];
            $dataset['currency_cols'] = [3, 4, 5, 6];
            $dataset['percent_cols'] = [7];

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
                ];
            }

            $avgMargin = $sumSales > 0 ? round(($sumProfit / $sumSales) * 100, 1) : 0.0;
            $totalIndex = count($dataset['rows']);
            $dataset['rows'][] = ['TOTAL', '', $sumQty, '', $sumHpp, $sumSales, $sumProfit, $avgMargin];
            $dataset['highlight_rows'][$totalIndex] = 'total';
        } else {
            $d = $reports->cashFlow($start, $end, $canSeeHpp ? 'owner' : 'spv');
            $dataset['orientation'] = 'portrait';
            $dataset['title'] = 'Laporan Arus Kas (Cash Flow)';
            $dataset['period'] = "{$d['period']['start']} s/d {$d['period']['end']}";
            $dataset['headers'] = ['Kanal', 'Keterangan', 'Nominal (Rp)'];
            $dataset['currency_cols'] = [2];
            $dataset['rows'][] = ['Kas Laci', 'Penjualan POS Tunai', (float) $d['drawer_channel']['sales_in']];
            $dataset['rows'][] = ['Kas Laci', 'Pembelian / Petty Cash Laci', -((float) $d['drawer_channel']['purchases_out'])];
            if (isset($d['non_cash_channel'])) {
                $dataset['rows'][] = ['Non-Tunai / Bank', 'Penjualan POS Non-Tunai', (float) $d['non_cash_channel']['sales_in']];
                $dataset['rows'][] = ['Non-Tunai / Bank', 'Pembelian Transfer/Pusat', -((float) $d['non_cash_channel']['purchases_out'])];
            }
            if (isset($d['net_cash_flow'])) {
                $totalIndex = count($dataset['rows']);
                $dataset['rows'][] = ['TOTAL', 'Arus Kas Bersih', (float) $d['net_cash_flow']];
                $dataset['highlight_rows'][$totalIndex] = 'total';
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

        $colCount = max(1, count($dataset['headers']));
        $lastCol = Coordinate::stringFromColumnIndex($colCount);

        // Brand title banner
        $sheet->mergeCells("A1:{$lastCol}1");
        $sheet->setCellValue('A1', strtoupper($dataset['cafe_name']) . ' — ' . $dataset['title']);
        $sheet->getStyle("A1:{$lastCol}1")->applyFromArray([
            'font' => ['bold' => true, 'size' => 14, 'color' => ['rgb' => 'FAF6F0']],
            'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => '3E2415']],
            'alignment' => ['vertical' => Alignment::VERTICAL_CENTER, 'horizontal' => Alignment::HORIZONTAL_LEFT],
        ]);
        $sheet->getRowDimension(1)->setRowHeight(28);

        // Period & generated metadata
        $sheet->mergeCells("A2:{$lastCol}2");
        $sheet->setCellValue('A2', "Periode: {$dataset['period']}   |   Dicetak oleh: {$dataset['generated_by']}   |   Waktu: {$dataset['generated_at']}");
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
            $sheet->setCellValue("{$col}{$headerRow}", $label);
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

        // Data rows
        $rowNum = $headerRow + 1;
        foreach ($dataset['rows'] as $rowIdx => $values) {
            foreach ($values as $colIdx => $val) {
                $col = Coordinate::stringFromColumnIndex($colIdx + 1);
                $cell = "{$col}{$rowNum}";
                $sheet->setCellValue($cell, $val);

                if (isset($currencySet[$colIdx]) && is_numeric($val)) {
                    $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('#,##0;(#,##0);"-"');
                    $sheet->getStyle($cell)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);
                } elseif (isset($percentSet[$colIdx]) && is_numeric($val)) {
                    $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('0.0"%"');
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

        // Auto-size columns
        for ($i = 1; $i <= $colCount; $i++) {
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
            $writer->save('php://output');
        }, $filename, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ]);
    }

    /**
     * Render a print-ready PDF download using DomPDF.
     */
    public function toPdfResponse(array $dataset, string $filename): Response
    {
        $pdf = Pdf::loadView('reports.export-pdf', ['dataset' => $dataset])
            ->setPaper('a4', $dataset['orientation'] === 'portrait' ? 'portrait' : 'landscape');

        return $pdf->download($filename);
    }
}
