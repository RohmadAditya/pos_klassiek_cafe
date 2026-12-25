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
        $pmId = $request->query('payment_method_id') ? (int) $request->query('payment_method_id') : null;
        $userId = $request->query('user_id') ? (int) $request->query('user_id') : null;
        $orderType = $request->query('order_type') ?: null;

        return response()->json(
            $reports->salesAndVoid(
                $request->query('start_date'),
                $request->query('end_date'),
                $request->user()->canSeeHpp(),
                $pmId,
                $userId,
                $orderType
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

        $dataset = $exporter->buildDataset($type, $request, $reports);
        $filename = "klassiek-{$type}-" . now()->format('Ymd-His') . '.csv';

        return response()->streamDownload(function () use ($dataset) {
            $out = fopen('php://output', 'w');
            // UTF-8 BOM for proper rendering in Microsoft Excel on Windows
            fwrite($out, "\xEF\xBB\xBF");

            fputcsv($out, $dataset['headers']);
            foreach ($dataset['rows'] as $row) {
                fputcsv($out, $row);
            }

            foreach ($dataset['extra_sections'] ?? [] as $section) {
                fputcsv($out, []);
                fputcsv($out, [$section['title']]);
                fputcsv($out, $section['headers']);
                foreach ($section['rows'] as $row) {
                    fputcsv($out, $row);
                }
            }

            fclose($out);
        }, $filename, ['Content-Type' => 'text/csv; charset=UTF-8']);
    }
}
