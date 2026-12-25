<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>{{ $dataset['title'] }}</title>
  <style>
    @page {
      margin: 16mm 12mm 16mm 12mm;
    }
    body {
      font-family: DejaVu Sans, sans-serif;
      font-size: 8.5px;
      color: #3E2415;
      margin: 0;
      padding: 0;
    }
    .header {
      background: #3E2415;
      color: #FAF6F0;
      padding: 12px 16px;
      border-radius: 6px;
      margin-bottom: 10px;
    }
    .header h1 {
      font-size: 13.5px;
      margin: 0 0 3px 0;
      letter-spacing: 0.3px;
    }
    .header .meta {
      font-size: 8px;
      color: #E5DACB;
      margin: 0;
    }
    .info-bar {
      font-size: 8px;
      color: #6E5849;
      margin-bottom: 10px;
      padding: 6px 10px;
      background: #FAF6F0;
      border: 1px solid #E5DACB;
      border-radius: 4px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    thead {
      display: table-header-group;
    }
    tr {
      page-break-inside: avoid;
    }
    thead th {
      background: #F3ECE1;
      color: #3E2415;
      font-weight: bold;
      font-size: 8px;
      text-align: left;
      padding: 5px 6px;
      border: 1px solid #E5DACB;
    }
    tbody td {
      padding: 4.5px 6px;
      border: 1px solid #E5DACB;
      vertical-align: top;
    }
    tbody tr:nth-child(even) td {
      background: #FAF6F0;
    }
    tbody tr.row-subtotal td {
      background: #F3ECE1 !important;
      font-weight: bold;
      color: #3E2415;
    }
    tbody tr.row-total td {
      background: #3E2415 !important;
      color: #FAF6F0;
      font-weight: bold;
      font-size: 9px;
    }
    .section-title {
      margin: 14px 0 6px 0;
      padding: 5px 8px;
      background: #E5DACB;
      color: #3E2415;
      font-weight: bold;
      font-size: 9px;
      border-radius: 3px;
    }
    .num {
      text-align: right;
      white-space: nowrap;
    }
    .neg {
      color: #B91C1C;
    }
    .footer {
      position: fixed;
      bottom: -11mm;
      left: 0;
      right: 0;
      font-size: 7.5px;
      color: #6E5849;
      border-top: 1px solid #E5DACB;
      padding-top: 4px;
    }
    .page-number:after {
      content: "Halaman " counter(page) " / " counter(pages);
      float: right;
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>{{ strtoupper($dataset['cafe_name']) }} — {{ $dataset['title'] }}</h1>
    <p class="meta">
      @if($dataset['cafe_address']){{ $dataset['cafe_address'] }}@endif
      @if($dataset['cafe_phone']) · {{ $dataset['cafe_phone'] }}@endif
    </p>
  </div>

  <div class="info-bar">
    <strong>Periode:</strong> {{ $dataset['period'] }}
    &nbsp;&nbsp;|&nbsp;&nbsp;
    <strong>Dicetak oleh:</strong> {{ $dataset['generated_by'] }}
    &nbsp;&nbsp;|&nbsp;&nbsp;
    <strong>Waktu cetak:</strong> {{ $dataset['generated_at'] }}
  </div>

  @php
    $currencySet = array_flip($dataset['currency_cols']);
    $percentSet = array_flip($dataset['percent_cols']);
    $numberSet = array_flip($dataset['number_cols'] ?? []);
  @endphp

  <table>
    <thead>
      <tr>
        @foreach($dataset['headers'] as $idx => $label)
          <th class="{{ isset($currencySet[$idx]) || isset($percentSet[$idx]) || isset($numberSet[$idx]) ? 'num' : '' }}">{{ $label }}</th>
        @endforeach
      </tr>
    </thead>
    <tbody>
      @forelse($dataset['rows'] as $rowIdx => $values)
        @php
          $highlight = $dataset['highlight_rows'][$rowIdx] ?? null;
          $trClass = $highlight === 'total' ? 'row-total' : ($highlight === 'subtotal' ? 'row-subtotal' : '');
        @endphp
        <tr class="{{ $trClass }}">
          @foreach($values as $colIdx => $val)
            @if(isset($currencySet[$colIdx]) && is_numeric($val))
              @php $isNeg = ((float) $val) < 0 && $highlight !== 'total'; @endphp
              <td class="num {{ $isNeg ? 'neg' : '' }}">
                {{ ((float) $val) < 0 ? '-Rp ' . number_format(abs((float) $val), 0, ',', '.') : 'Rp ' . number_format((float) $val, 0, ',', '.') }}
              </td>
            @elseif(isset($percentSet[$colIdx]) && is_numeric($val))
              <td class="num">{{ number_format((float) $val, 1, ',', '.') }}%</td>
            @elseif(isset($numberSet[$colIdx]) && is_numeric($val))
              <td class="num">{{ rtrim(rtrim(number_format((float) $val, 3, ',', '.'), '0'), ',') }}</td>
            @else
              <td>{{ $val }}</td>
            @endif
          @endforeach
        </tr>
      @empty
        <tr>
          <td colspan="{{ count($dataset['headers']) }}" style="text-align:center; padding:16px; color:#6E5849;">
            Tidak ada data pada periode yang dipilih.
          </td>
        </tr>
      @endforelse
    </tbody>
  </table>

  @foreach($dataset['extra_sections'] ?? [] as $section)
    @php $secCurrencySet = array_flip($section['currency_cols'] ?? []); @endphp
    <div class="section-title">{{ $section['title'] }}</div>
    <table>
      <thead>
        <tr>
          @foreach($section['headers'] as $idx => $label)
            <th class="{{ isset($secCurrencySet[$idx]) ? 'num' : '' }}">{{ $label }}</th>
          @endforeach
        </tr>
      </thead>
      <tbody>
        @foreach($section['rows'] as $values)
          <tr>
            @foreach($values as $colIdx => $val)
              @if(isset($secCurrencySet[$colIdx]) && is_numeric($val))
                @php $isNeg = ((float) $val) < 0; @endphp
                <td class="num {{ $isNeg ? 'neg' : '' }}">
                  {{ ((float) $val) < 0 ? '-Rp ' . number_format(abs((float) $val), 0, ',', '.') : 'Rp ' . number_format((float) $val, 0, ',', '.') }}
                </td>
              @else
                <td>{{ $val }}</td>
              @endif
            @endforeach
          </tr>
        @endforeach
      </tbody>
    </table>
  @endforeach

  <div class="footer">
    <span>Dokumen dihasilkan otomatis oleh {{ $dataset['cafe_name'] }} (Klassiek POS).</span>
    <span class="page-number"></span>
  </div>
</body>
</html>
