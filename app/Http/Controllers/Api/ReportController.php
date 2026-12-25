<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ChartOfAccount;
use App\Services\ReportExportService;
use App\Services\ReportService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ReportController extends Controller
{
    public function profitLoss(Request $request, ReportService $reports): JsonResponse
    {
        return response()->json(
            $reports->profitLoss($request->query('start_date'), $request->query('end_date'))
        );
    }

    public function cashFlow(Request $request, ReportService $reports): JsonResponse
    {
        return response()->json(
            $reports->cashFlow(
                $request->query('start_date'),
                $request->query('end_date'),
                $request->user()->canSeeHpp() ? 'owner' : 'spv'
            )
        );
    }

    public function generalLedger(Request $request, ReportService $reports): JsonResponse
    {
        $coaId = $request->query('coa_id') ? (int) $request->query('coa_id') : null;
        $data = $reports->generalLedger(
            $request->query('start_date'),
            $request->query('end_date'),
            $coaId
        );
        $data['coas'] = ChartOfAccount::orderBy('code')->get();

        return response()->json($data);
    }

    public function salesVoid(Request $request, ReportService $reports): JsonResponse
    {
        return response()->json(
            $reports->salesAndVoid(
                $request->query('start_date'),
                $request->query('end_date'),
                $request->user()->canSeeHpp()
            )
        );
    }

    public function warehouse(Request $request, ReportService $reports): JsonResponse
    {
        return response()->json(
            $reports->warehouseReport($request->query('start_date'), $request->query('end_date'))
        );
    }

    public function cogs(Request $request, ReportService $reports): JsonResponse
    {
        $categoryId = $request->query('category_id') ? (int) $request->query('category_id') : null;

        return response()->json(
            $reports->cogsAnalysis(
                $request->query('start_date'),
                $request->query('end_date'),
                $categoryId,
                $request->query('search')
            )
        );
    }

    public function exportExcel(Request $request, string $type, ReportService $reports, ReportExportService $exporter): StreamedResponse|JsonResponse
    {
        $user = $request->user();
        $restrictedForSpv = ['profit-loss', 'general-ledger', 'cogs'];
        if (in_array($type, $restrictedForSpv, true) && ! $user->canSeeHpp()) {
            return response()->json(['message' => '403 Forbidden'], 403);
        }

        $dataset = $exporter->buildDataset($type, $request, $reports);
        $filename = "klassiek-{$type}-" . now()->format('Ymd-His') . '.xlsx';

        return $exporter->toExcelResponse($dataset, $filename);
    }

    public function exportPdf(Request $request, string $type, ReportService $reports, ReportExportService $exporter): Response|JsonResponse
    {
        $user = $request->user();
        $restrictedForSpv = ['profit-loss', 'general-ledger', 'cogs'];
        if (in_array($type, $restrictedForSpv, true) && ! $user->canSeeHpp()) {
            return response()->json(['message' => '403 Forbidden'], 403);
        }

        $dataset = $exporter->buildDataset($type, $request, $reports);
        $filename = "klassiek-{$type}-" . now()->format('Ymd-His') . '.pdf';

        return $exporter->toPdfResponse($dataset, $filename);
    }

    public function exportCsv(Request $request, string $type, ReportService $reports, ReportExportService $exporter): StreamedResponse|Response|JsonResponse
    {
        $format = strtolower((string) $request->query('format', 'csv'));
        if ($format === 'xlsx' || $format === 'excel') {
            return $this->exportExcel($request, $type, $reports, $exporter);
        }
        if ($format === 'pdf') {
            return $this->exportPdf($request, $type, $reports, $exporter);
        }

        $user = $request->user();
        $restrictedForSpv = ['profit-loss', 'general-ledger', 'cogs'];
        if (in_array($type, $restrictedForSpv, true) && ! $user->canSeeHpp()) {
            return response()->json(['message' => '403 Forbidden'], 403);
        }

        $start = $request->query('start_date');
        $end = $request->query('end_date');

        $filename = "klassiek-{$type}-" . now()->format('Ymd-His') . '.csv';

        return response()->streamDownload(function () use ($type, $start, $end, $user, $reports, $request) {
            $out = fopen('php://output', 'w');

            if ($type === 'profit-loss') {
                $d = $reports->profitLoss($start, $end);
                fputcsv($out, ['Komponen Laba Rugi', 'Nominal (Rp)']);
                fputcsv($out, ['Pendapatan Penjualan Kotor', $d['gross_sales']]);
                fputcsv($out, ['Potongan Promo', -$d['promo_discounts']]);
                fputcsv($out, ['Void Penjualan', -$d['void_amount']]);
                fputcsv($out, ['Pendapatan Bersih', $d['net_sales']]);
                fputcsv($out, ['Total HPP Terjual (Snapshot)', -$d['total_cogs']]);
                fputcsv($out, ['Laba Kotor (Gross Profit)', $d['gross_profit']]);
                fputcsv($out, ['Pendapatan Lain-Lain', $d['other_income']]);
                fputcsv($out, ['Beban Operasional Petty Cash', -$d['petty_cash_expenses']]);
                fputcsv($out, ['Beban Utilitas, Gaji & Umum', -$d['utility_salary_rent']]);
                fputcsv($out, ['Selisih Kas Shift & Stok Opname', -$d['inventory_and_shift_variance']]);
                fputcsv($out, ['Laba Bersih Operasional', $d['net_operating_profit']]);
            } elseif ($type === 'general-ledger') {
                $d = $reports->generalLedger($start, $end, $request->query('coa_id') ? (int) $request->query('coa_id') : null);
                fputcsv($out, ['Tanggal', 'No Referensi', 'Akun COA', 'Keterangan', 'Debit', 'Kredit', 'Saldo Berjalan']);
                foreach ($d['entries'] as $row) {
                    fputcsv($out, [$row['entry_date'], $row['reference_no'], $row['account_name'], $row['description'], $row['debit'], $row['credit'], $row['running_balance']]);
                }
            } elseif ($type === 'sales-void') {
                $d = $reports->salesAndVoid($start, $end, $user->canSeeHpp());
                $headers = ['Invoice', 'Tanggal', 'Tipe', 'Meja', 'Pelanggan', 'Kasir', 'Metode', 'Total', 'Status'];
                if ($user->canSeeHpp()) {
                    $headers[] = 'Total HPP';
                    $headers[] = 'Laba Kotor';
                }
                fputcsv($out, $headers);
                foreach (array_merge($d['sales'], $d['voids']) as $row) {
                    $csvRow = [$row['invoice_no'], $row['created_at'], $row['order_type'], $row['table_no'], $row['customer_name'], $row['cashier'], $row['payment_method'], $row['grand_total'], $row['status']];
                    if ($user->canSeeHpp()) {
                        $csvRow[] = $row['total_hpp'] ?? 0;
                        $csvRow[] = $row['gross_profit'] ?? 0;
                    }
                    fputcsv($out, $csvRow);
                }
            } elseif ($type === 'warehouse') {
                $d = $reports->warehouseReport($start, $end);
                fputcsv($out, ['Kode', 'Bahan Baku', 'Satuan', 'Stok Awal', 'Stock In', 'Stock Out', 'Opname', 'Stok Akhir', 'Harga Beli Terakhir', 'Nilai Aset']);
                foreach ($d['items'] as $row) {
                    fputcsv($out, [$row['code'], $row['name'], $row['unit'], $row['start_stock'], $row['stock_in'], $row['stock_out'], $row['opname_adjustment'], $row['current_stock'], $row['last_buy_price'], $row['asset_value']]);
                }
            } elseif ($type === 'cogs') {
                $d = $reports->cogsAnalysis($start, $end, $request->query('category_id') ? (int) $request->query('category_id') : null, $request->query('search'));
                fputcsv($out, ['Produk', 'Kategori', 'Qty Terjual', 'HPP Satuan (Snapshot)', 'Total HPP', 'Total Penjualan', 'Laba Kotor', 'Margin (%)']);
                foreach ($d['items'] as $row) {
                    fputcsv($out, [$row['product_name'], $row['category_name'], $row['qty_sold'], $row['unit_hpp_snapshot'], $row['total_hpp'], $row['total_sales'], $row['gross_profit'], $row['gross_margin_pct']]);
                }
            } else {
                $d = $reports->cashFlow($start, $end, $user->canSeeHpp() ? 'owner' : 'spv');
                fputcsv($out, ['Kanal', 'Keterangan', 'Nominal']);
                fputcsv($out, ['Kas Laci', 'Penjualan POS Tunai', $d['drawer_channel']['sales_in']]);
                fputcsv($out, ['Kas Laci', 'Pembelian / Petty Cash Laci', -$d['drawer_channel']['purchases_out']]);
                if (isset($d['non_cash_channel'])) {
                    fputcsv($out, ['Non-Tunai / Bank', 'Penjualan POS Non-Tunai', $d['non_cash_channel']['sales_in']]);
                    fputcsv($out, ['Non-Tunai / Bank', 'Pembelian Transfer/Pusat', -$d['non_cash_channel']['purchases_out']]);
                }
            }

            fclose($out);
        }, $filename, ['Content-Type' => 'text/csv; charset=UTF-8']);
    }
}
