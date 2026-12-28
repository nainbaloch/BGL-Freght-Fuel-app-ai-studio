import * as XLSX from 'xlsx';
import {
  DatabaseState,
  FreightImpactBaseline,
  FreightImpactDay,
  FreightImpactImport,
  FreightImpactMonth,
  FreightImpactReport,
  FreightTripRow,
} from '../types/models';
import { APPROVED_DEFAULTS, calculateRecommendation, CalculationSettings } from './freightCalculator';
import { getSavedFreightImpactEntries, readDailyImpactReport } from './database';
import { daysInMonth, formatMonthLabel, parseIsoParts, roundHalfUp, toIsoDate } from '../utils/fmt';

interface FreightPeriod {
  effectiveDate: string;
  total: number;
  market: number | null;
  retail: number | null;
}

function normalizeHeader(text: string): string {
  return text.trim().toLowerCase().replace(/[\s#]+/g, '');
}

function tryTripNumber(cell: XLSX.CellObject | undefined): number | null {
  if (!cell || cell.v == null || cell.v === '') return null;
  if (typeof cell.v === 'number') return Number.isFinite(cell.v) ? cell.v : null;
  const cleaned = String(cell.v).trim().replace(/,/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function tryTripDate(cell: XLSX.CellObject | undefined): string | null {
  if (!cell || cell.v == null || cell.v === '') return null;
  if (typeof cell.v === 'number' && cell.v > 20000 && cell.v < 80000) {
    const parsed = XLSX.SSF.parse_date_code(cell.v);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return toIsoDate(parsed.y, parsed.m, parsed.d);
    }
    return null;
  }
  const text = String(cell.w ?? cell.v).trim();
  if (!text) return null;
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return toIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (dmy) {
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    return toIsoDate(year, Number(dmy[2]), Number(dmy[1]));
  }
  const dt = new Date(text);
  if (!Number.isNaN(dt.getTime())) {
    return toIsoDate(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
  }
  return null;
}

export async function readFreightImpactWorkbook(file: File): Promise<FreightImpactImport> {
  try {
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: 'array', cellDates: false });

    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      const ref = ws['!ref'];
      if (!ref) continue;
      const range = XLSX.utils.decode_range(ref);
      const lastRow = range.e.r + 1;
      const lastCol = range.e.c + 1;

      for (let r = 1; r <= Math.min(20, lastRow); r++) {
        let truck = 0;
        let qty = 0;
        let date = 0;
        let freight = 0;

        for (let c = 1; c <= Math.min(40, lastCol); c++) {
          const cell = ws[XLSX.utils.encode_cell({ r: r - 1, c: c - 1 })];
          const key = normalizeHeader(String(cell?.w ?? cell?.v ?? ''));
          if (!key) continue;
          if (!truck && ['truck', 'truckno', 'vehicle', 'vehicleno', 'truckno.'].includes(key)) truck = c;
          else if (!qty && ['qty', 'quantity', 'ton', 'tons', 'tonnage', 'mt'].includes(key)) qty = c;
          else if (!date && ['tladatetime', 'tladate', 'date', 'datetime', 'tla'].includes(key)) date = c;
          else if (!freight && ['freight', 'freightrate', 'rate'].includes(key)) freight = c;
        }

        if (qty > 0 && date > 0 && (truck > 0 || freight > 0)) {
          const rows: FreightTripRow[] = [];
          const seen = new Set<string>();
          const skippedRows: number[] = [];
          let read = 0;
          let zeroQty = 0;
          let duplicates = 0;

          for (let dr = r + 1; dr <= lastRow; dr++) {
            const cTruck = truck ? ws[XLSX.utils.encode_cell({ r: dr - 1, c: truck - 1 })] : undefined;
            const cQty = ws[XLSX.utils.encode_cell({ r: dr - 1, c: qty - 1 })];
            const cDate = ws[XLSX.utils.encode_cell({ r: dr - 1, c: date - 1 })];
            const cFreight = freight ? ws[XLSX.utils.encode_cell({ r: dr - 1, c: freight - 1 })] : undefined;

            const empty =
              (!cTruck || cTruck.v == null || String(cTruck.v).trim() === '') &&
              (!cQty || cQty.v == null || String(cQty.v).trim() === '') &&
              (!cDate || cDate.v == null || String(cDate.v).trim() === '') &&
              (!cFreight || cFreight.v == null || String(cFreight.v).trim() === '');
            if (empty) continue;

            read++;
            const truckVal = String(cTruck?.w ?? cTruck?.v ?? '').trim() || `Trip-${dr}`;
            const qtyVal = tryTripNumber(cQty);
            const dateVal = tryTripDate(cDate);
            const freightVal = freight ? tryTripNumber(cFreight) : 0;
            const hasValidFreight = !freight || (freightVal != null && freightVal > 0);

            if (qtyVal == null || qtyVal < 0 || !dateVal || !hasValidFreight) {
              skippedRows.push(dr);
              continue;
            }
            if (qtyVal === 0) zeroQty++;

            const fNum = freightVal && freightVal > 0 ? freightVal : 0;
            const key = `${truckVal.toUpperCase()}|${qtyVal}|${dateVal}|${fNum}`;
            if (seen.has(key)) duplicates++;
            seen.add(key);

            rows.push({ truck: truckVal, qty: qtyVal, date: dateVal, freight: fNum, sourceRow: dr });
          }

          const warnings: string[] = [];
          if (skippedRows.length > 0) {
            const sample = skippedRows.slice(0, 8).join(', ');
            warnings.push(`${skippedRows.length} row(s) skipped (invalid or empty) — Excel rows: ${sample}${skippedRows.length > 8 ? ' ...' : ''}`);
          }
          if (zeroQty > 0) warnings.push(`${zeroQty} row(s) have Qty = 0 — included in trip totals.`);
          if (duplicates > 0) warnings.push(`${duplicates} row(s) look like exact duplicates (not removed).`);

          return {
            fileName: file.name,
            rows,
            rowsRead: read,
            rowsSkipped: skippedRows.length,
            zeroQtyRows: zeroQty,
            duplicateLookingRows: duplicates,
            warnings,
            error: rows.length === 0 ? 'No valid trip row found in the Excel file.' : null,
          };
        }
      }
    }

    return {
      fileName: file.name,
      rows: [],
      rowsRead: 0,
      rowsSkipped: 0,
      zeroQtyRows: 0,
      duplicateLookingRows: 0,
      warnings: [],
      error: 'Could not find Truck #, Qty, TLA DateTime (or Date) and Freight columns in the Excel file.',
    };
  } catch (err) {
    return {
      fileName: file.name,
      rows: [],
      rowsRead: 0,
      rowsSkipped: 0,
      zeroQtyRows: 0,
      duplicateLookingRows: 0,
      warnings: [],
      error: `Could not open Excel file: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function getImportMonths(imp: FreightImpactImport): FreightImpactMonth[] {
  const map = new Map<string, FreightImpactMonth>();
  for (const r of imp.rows) {
    const p = parseIsoParts(r.date);
    if (!p) continue;
    const key = `${p.year}-${String(p.month).padStart(2, '0')}`;
    const existing = map.get(key);
    if (existing) existing.rowCount += 1;
    else map.set(key, { year: p.year, month: p.month, rowCount: 1, label: formatMonthLabel(p.year, p.month) });
  }
  return Array.from(map.values()).sort((a, b) => a.year - b.year || a.month - b.month);
}

function loadPeriods(db: DatabaseState): FreightPeriod[] {
  const rows = db.freightRates
    .filter((r) => !r.deletedAt && r.totalFreight != null && Number.isFinite(r.totalFreight))
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id - b.id);

  let lastMarket: number | null = null;
  let lastRetail: number | null = null;
  return rows.map((r) => {
    if (r.newMarket != null && r.newMarket > 0) lastMarket = r.newMarket;
    if (r.newRetail != null && r.newRetail > 0) lastRetail = r.newRetail;
    return {
      effectiveDate: r.effectiveDate,
      total: r.totalFreight!,
      market: lastMarket,
      retail: lastRetail,
    };
  });
}

function periodFor(periods: FreightPeriod[], date: string): FreightPeriod | null {
  let found: FreightPeriod | null = null;
  for (const p of periods) {
    if (p.effectiveDate > date) break;
    found = p;
  }
  return found;
}

function baselineFor(
  period: FreightPeriod | null,
  hsdLookup: (date: string) => number | null,
): { settings: CalculationSettings; revision: string | null } {
  if (!period) return { settings: APPROVED_DEFAULTS, revision: null };
  const baseHsd = hsdLookup(period.effectiveDate);
  if (baseHsd == null || baseHsd <= 0) return { settings: APPROVED_DEFAULTS, revision: null };
  return {
    settings: {
      marketDieselBase: baseHsd,
      marketRate: period.market ?? APPROVED_DEFAULTS.marketRate,
      retailRate: period.retail ?? APPROVED_DEFAULTS.retailRate,
      retailBase: APPROVED_DEFAULTS.retailBase,
      retailDieselBase: APPROVED_DEFAULTS.retailDieselBase,
      passThrough: APPROVED_DEFAULTS.passThrough,
      currentTotal: period.total,
    },
    revision: period.effectiveDate,
  };
}

function actualSplit(
  period: FreightPeriod | null,
  tons: number,
  dayRate: number,
  live: CalculationSettings,
): [number | null, number | null] {
  if (tons <= 0) return [null, null];
  if (period && period.total > 0 && period.market != null && Math.abs(dayRate - period.total) <= 0.001) {
    return [tons * period.market, tons * (period.total - period.market)];
  }
  if (
    Math.abs(live.marketRate + live.retailRate - live.currentTotal) < 0.005 &&
    Math.abs(dayRate - live.currentTotal) <= 0.001
  ) {
    return [tons * live.marketRate, tons * live.retailRate];
  }
  return [null, null];
}

export function buildFreightImpactReport(
  db: DatabaseState,
  imp: FreightImpactImport | null,
  year: number,
  month: number,
): FreightImpactReport {
  const daily = readDailyImpactReport(db, Number.MAX_SAFE_INTEGER, false);
  const hsdByDate = new Map<string, number>();
  for (const row of daily.rows) {
    hsdByDate.set(row.date, row.dieselRate);
  }
  const hsdLookup = (d: string) => hsdByDate.get(d) ?? null;

  const periods = loadPeriods(db);
  const eraRate = (d: string) => periodFor(periods, d)?.total ?? 0;
  const live = baselineFor(periods.length > 0 ? periods[periods.length - 1] : null, hsdLookup).settings;

  const monthRows = (imp?.rows ?? []).filter((r) => {
    const p = parseIsoParts(r.date);
    return p && p.year === year && p.month === month;
  });
  const savedEntries = getSavedFreightImpactEntries(db).filter((e) => {
    const p = parseIsoParts(e.date);
    return p && p.year === year && p.month === month;
  });

  const settingsSplitOk = Math.abs(live.marketRate + live.retailRate - live.currentTotal) < 0.005;
  const canSplit = (date: string, dayRate: number) => {
    const [m, r] = actualSplit(periodFor(periods, date), 1, dayRate, live);
    return m != null && r != null;
  };
  const excelSplitOk = monthRows.length > 0 && monthRows.every((r) => r.freight > 0 && canSplit(r.date, r.freight));
  const manualSplitOk = savedEntries.some((sv) => {
    const h = hsdLookup(sv.date);
    return h != null && h > 0;
  });
  const splitAvailable = settingsSplitOk && (excelSplitOk || manualSplitOk);

  const days: FreightImpactDay[] = [];

  // Group Excel rows by date
  const grouped = new Map<string, FreightTripRow[]>();
  for (const row of monthRows) {
    const list = grouped.get(row.date);
    if (list) list.push(row);
    else grouped.set(row.date, [row]);
  }

  for (const [date, group] of Array.from(grouped.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const trips = new Set(group.map((r) => r.truck.trim().toUpperCase())).size;
    const tons = group.reduce((s, r) => s + r.qty, 0);
    const actualAmount = group.reduce((s, r) => s + r.qty * (r.freight > 0 ? r.freight : eraRate(r.date)), 0);

    const period = periodFor(periods, date);
    const baseline = baselineFor(period, hsdLookup);
    const hsd = hsdLookup(date);

    let marketRate: number | null = null;
    let retailRate: number | null = null;
    let marketExpected: number | null = null;
    let retailExpected: number | null = null;
    let marketBase: number | null = null;
    let marketDieselBase: number | null = null;
    let retailBase: number | null = null;
    let retailDieselBase: number | null = null;

    if (hsd != null && hsd > 0) {
      const calc = calculateRecommendation(hsd, baseline.settings);
      marketRate = calc.calculatedMarketExact;
      retailRate = calc.calculatedRetailExact;
      marketExpected = roundHalfUp(tons * calc.calculatedMarketExact);
      retailExpected = roundHalfUp(tons * calc.calculatedRetailExact);
      marketBase = baseline.settings.marketRate;
      marketDieselBase = baseline.settings.marketDieselBase;
      retailBase = baseline.settings.retailBase;
      retailDieselBase = baseline.settings.retailDieselBase;
    }

    const actualRate = tons > 0 ? actualAmount / tons : 0;
    const [mAct, rAct] = actualSplit(period, tons, actualRate, live);
    const expectedRate = marketRate != null && retailRate != null ? marketRate + retailRate : null;
    const expectedAmount = marketExpected != null && retailExpected != null ? marketExpected + retailExpected : null;

    days.push({
      date,
      trips,
      tons,
      actualAmount,
      hsd,
      marketRate,
      retailRate,
      marketExpected,
      retailExpected,
      marketActual: mAct,
      retailActual: rAct,
      applicableRate: eraRate(date) > 0 ? eraRate(date) : null,
      marketActualRate: baseline.settings.marketRate,
      retailActualRate: baseline.settings.retailRate,
      marketBase,
      marketDieselBase,
      retailBase,
      retailDieselBase,
      baselineRevision: baseline.revision,
      actualRate,
      expectedRate,
      expectedAmount,
      difference: expectedAmount != null ? actualAmount - expectedAmount : null,
      marketDifference: mAct != null && marketExpected != null ? mAct - marketExpected : null,
      retailDifference: rAct != null && retailExpected != null ? rAct - retailExpected : null,
    });
  }

  // Manual entries not covered by Excel
  const presentDates = new Set(days.map((d) => d.date));
  for (const sv of savedEntries) {
    if (presentDates.has(sv.date)) continue;
    presentDates.add(sv.date);
    const era = eraRate(sv.date);
    const period = periodFor(periods, sv.date);
    const baseline = baselineFor(period, hsdLookup);
    const [mAct, rAct] = actualSplit(period, sv.tons, era, live);
    const hsd = hsdLookup(sv.date);

    let marketRate: number | null = null;
    let retailRate: number | null = null;
    let marketExpected: number | null = null;
    let retailExpected: number | null = null;
    let marketBase: number | null = null;
    let marketDieselBase: number | null = null;
    let retailBase: number | null = null;
    let retailDieselBase: number | null = null;

    if (hsd != null && hsd > 0) {
      const calc = calculateRecommendation(hsd, baseline.settings);
      marketRate = calc.calculatedMarketExact;
      retailRate = calc.calculatedRetailExact;
      marketExpected = roundHalfUp(sv.tons * calc.calculatedMarketExact);
      retailExpected = roundHalfUp(sv.tons * calc.calculatedRetailExact);
      marketBase = baseline.settings.marketRate;
      marketDieselBase = baseline.settings.marketDieselBase;
      retailBase = baseline.settings.retailBase;
      retailDieselBase = baseline.settings.retailDieselBase;
    }

    const actualAmount = sv.tons * (era > 0 ? era : 0);
    const expectedRate = marketRate != null && retailRate != null ? marketRate + retailRate : null;
    const expectedAmount = marketExpected != null && retailExpected != null ? marketExpected + retailExpected : null;

    days.push({
      date: sv.date,
      trips: sv.trips ?? 1,
      tons: sv.tons,
      actualAmount,
      hsd,
      marketRate,
      retailRate,
      marketExpected,
      retailExpected,
      marketActual: mAct,
      retailActual: rAct,
      applicableRate: era > 0 ? era : null,
      marketActualRate: baseline.settings.marketRate,
      retailActualRate: baseline.settings.retailRate,
      marketBase,
      marketDieselBase,
      retailBase,
      retailDieselBase,
      baselineRevision: baseline.revision,
      actualRate: sv.tons > 0 ? actualAmount / sv.tons : era,
      expectedRate,
      expectedAmount,
      difference: expectedAmount != null ? actualAmount - expectedAmount : null,
      marketDifference: mAct != null && marketExpected != null ? mAct - marketExpected : null,
      retailDifference: rAct != null && retailExpected != null ? rAct - retailExpected : null,
    });
  }

  // Zero-ton day padding (RULES.md #14 & #15)
  const dim = daysInMonth(year, month);
  let lastHsdDate: string | null = null;
  for (let d = 1; d <= dim; d++) {
    const iso = toIsoDate(year, month, d);
    const v = hsdLookup(iso);
    if (v != null && v > 0) lastHsdDate = iso;
  }

  if (lastHsdDate) {
    for (let d = 1; d <= dim; d++) {
      const iso = toIsoDate(year, month, d);
      if (iso > lastHsdDate) break;
      if (presentDates.has(iso)) continue;
      const hsd = hsdLookup(iso);
      const era = eraRate(iso);
      const baseline = baselineFor(periodFor(periods, iso), hsdLookup);

      let marketRate: number | null = null;
      let retailRate: number | null = null;
      let marketBase: number | null = null;
      let marketDieselBase: number | null = null;
      let retailBase: number | null = null;
      let retailDieselBase: number | null = null;

      if (hsd != null && hsd > 0) {
        const calc = calculateRecommendation(hsd, baseline.settings);
        marketRate = calc.calculatedMarketExact;
        retailRate = calc.calculatedRetailExact;
        marketBase = baseline.settings.marketRate;
        marketDieselBase = baseline.settings.marketDieselBase;
        retailBase = baseline.settings.retailBase;
        retailDieselBase = baseline.settings.retailDieselBase;
      }

      days.push({
        date: iso,
        trips: 0,
        tons: 0,
        actualAmount: 0,
        hsd,
        marketRate,
        retailRate,
        marketExpected: hsd != null ? 0 : null,
        retailExpected: hsd != null ? 0 : null,
        marketActual: null,
        retailActual: null,
        applicableRate: era > 0 ? era : null,
        marketActualRate: baseline.settings.marketRate,
        retailActualRate: baseline.settings.retailRate,
        marketBase,
        marketDieselBase,
        retailBase,
        retailDieselBase,
        baselineRevision: baseline.revision,
        actualRate: era,
        expectedRate: marketRate != null && retailRate != null ? marketRate + retailRate : null,
        expectedAmount: hsd != null ? 0 : null,
        difference: hsd != null ? 0 : null,
        marketDifference: null,
        retailDifference: null,
      });
    }
  }

  days.sort((a, b) => a.date.localeCompare(b.date));

  const baselines: FreightImpactBaseline[] = [];
  for (const d of days) {
    if (d.expectedAmount == null || d.marketBase == null || d.marketDieselBase == null || d.retailBase == null || d.retailDieselBase == null) {
      continue;
    }
    const last = baselines[baselines.length - 1];
    if (
      last &&
      last.marketBase === d.marketBase &&
      last.marketDieselBase === d.marketDieselBase &&
      last.retailBase === d.retailBase &&
      last.retailDieselBase === d.retailDieselBase &&
      last.revision === d.baselineRevision
    ) {
      last.to = d.date;
    } else {
      baselines.push({
        from: d.date,
        to: d.date,
        marketBase: d.marketBase,
        marketDieselBase: d.marketDieselBase,
        retailBase: d.retailBase,
        retailDieselBase: d.retailDieselBase,
        revision: d.baselineRevision,
      });
    }
  }

  const tons = days.reduce((s, d) => s + d.tons, 0);
  const actualAmount = days.reduce((s, d) => s + d.actualAmount, 0);

  return {
    year,
    month,
    monthLabel: formatMonthLabel(year, month),
    days,
    splitAvailable,
    trips: days.reduce((s, d) => s + d.trips, 0),
    tons,
    actualAmount,
    expectedAmount: days.reduce((s, d) => s + (d.expectedAmount ?? 0), 0),
    difference: days.reduce((s, d) => s + (d.difference ?? 0), 0),
    marketActual: days.reduce((s, d) => s + (d.marketActual ?? 0), 0),
    retailActual: days.reduce((s, d) => s + (d.retailActual ?? 0), 0),
    marketExpected: days.reduce((s, d) => s + (d.marketExpected ?? 0), 0),
    retailExpected: days.reduce((s, d) => s + (d.retailExpected ?? 0), 0),
    marketDifference: days.reduce((s, d) => s + (d.marketDifference ?? 0), 0),
    retailDifference: days.reduce((s, d) => s + (d.retailDifference ?? 0), 0),
    actualRate: tons > 0 ? actualAmount / tons : 0,
    baselines,
    missingHsdDates: days.filter((d) => d.hsd == null).map((d) => d.date),
  };
}
