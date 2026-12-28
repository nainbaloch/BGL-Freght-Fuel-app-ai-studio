import * as XLSX from 'xlsx';
import { DatabaseState } from '../types/models';
import { allocateId } from './database';
import { toIsoDate } from '../utils/fmt';

export interface SheetStats {
  sheet: string;
  rowsExamined: number;
  inserted: number;
  updated: number;
  unchanged: number;
  flagged: number;
  skipped: number;
}

export interface WorkbookImportResult {
  success: boolean;
  db: DatabaseState;
  sheets: SheetStats[];
  error?: string;
  summary: string;
}

function parseExcelDate(cell: XLSX.CellObject | undefined): { parsed: string | null; raw: string } {
  if (!cell || cell.v == null || cell.v === '') return { parsed: null, raw: '' };

  if (cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    const iso = toIsoDate(cell.v.getFullYear(), cell.v.getMonth() + 1, cell.v.getDate());
    return { parsed: iso, raw: iso };
  }

  if (typeof cell.v === 'number' && cell.v > 20000 && cell.v < 80000) {
    const parsed = XLSX.SSF.parse_date_code(cell.v);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const iso = toIsoDate(parsed.y, parsed.m, parsed.d);
      return { parsed: iso, raw: iso };
    }
    return { parsed: null, raw: String(cell.v) };
  }

  const raw = String(cell.w ?? cell.v).trim();
  if (!raw) return { parsed: null, raw: '' };

  // ISO YYYY-MM-DD
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return {
      parsed: toIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3])),
      raw,
    };
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD-MMM-YY
  const dt = new Date(raw);
  if (!Number.isNaN(dt.getTime())) {
    return {
      parsed: toIsoDate(dt.getFullYear(), dt.getMonth() + 1, dt.getDate()),
      raw,
    };
  }

  return { parsed: null, raw };
}

function parseExcelNumber(cell: XLSX.CellObject | undefined, field: string): { value: number | null; issue: string | null } {
  if (!cell || cell.v == null || cell.v === '') return { value: null, issue: null };
  if (cell.t === 'e') return { value: null, issue: `FORMULA ERROR ${field}: ${cell.w ?? cell.v}` };
  if (typeof cell.v === 'number') {
    return Number.isFinite(cell.v) ? { value: cell.v, issue: null } : { value: null, issue: `NON-NUMERIC ${field}` };
  }
  if (typeof cell.v === 'boolean') return { value: null, issue: `NON-NUMERIC ${field}: boolean value` };
  const t = String(cell.v).trim();
  if (t === '-' || t === '–' || t === '—' || t === '') return { value: null, issue: null };
  const cleaned = t.replace(/,/g, '').replace(/%$/, '');
  const n = Number(cleaned);
  if (Number.isFinite(n)) {
    return { value: t.endsWith('%') ? n / 100 : n, issue: null };
  }
  return { value: null, issue: `NON-NUMERIC ${field}: '${t}'` };
}

function cellText(ws: XLSX.WorkSheet, r1: number, c1: number): string {
  const cell = ws[XLSX.utils.encode_cell({ r: r1 - 1, c: c1 - 1 })];
  if (!cell || cell.v == null) return '';
  return String(cell.w ?? cell.v).trim();
}

function cellObj(ws: XLSX.WorkSheet, r1: number, c1: number): XLSX.CellObject | undefined {
  return ws[XLSX.utils.encode_cell({ r: r1 - 1, c: c1 - 1 })];
}

function rowEmpty(ws: XLSX.WorkSheet, r1: number, cStart: number, cEnd: number): boolean {
  for (let c = cStart; c <= cEnd; c++) {
    const cell = cellObj(ws, r1, c);
    if (cell && cell.v != null && String(cell.v).trim() !== '') return false;
  }
  return true;
}

function sheetLastRow(ws: XLSX.WorkSheet): number {
  const ref = ws['!ref'];
  if (!ref) return 0;
  return XLSX.utils.decode_range(ref).e.r + 1;
}

export async function importApprovedWorkbook(
  file: File,
  currentDb: DatabaseState,
): Promise<WorkbookImportResult> {
  const startedAt = new Date().toISOString();
  const next = structuredClone(currentDb);

  try {
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: 'array', cellDates: false });

    const freightSheetName = wb.SheetNames.find((n) => n === 'Freight');
    const hsdSheetName = wb.SheetNames.find((n) => n === 'HSD Fuel' || n === 'Diesel');
    const dailySheetName = wb.SheetNames.find((n) => n === 'Daily Impact');

    if (!freightSheetName) {
      throw new Error("Workbook is missing the 'Freight' sheet.");
    }
    if (!hsdSheetName) {
      throw new Error("Workbook is missing the HSD history sheet ('HSD Fuel' or 'Diesel').");
    }

    const sheets: SheetStats[] = [];

    // 1. Freight sheet
    {
      const ws = wb.Sheets[freightSheetName];
      const last = sheetLastRow(ws);
      const stats: SheetStats = { sheet: 'Freight', rowsExamined: 0, inserted: 0, updated: 0, unchanged: 0, flagged: 0, skipped: 0 };

      for (let r = 3; r <= last; r++) {
        if (rowEmpty(ws, r, 3, 14)) continue;
        stats.rowsExamined++;

        const start = parseExcelDate(cellObj(ws, r, 3));
        if (!start.parsed) {
          stats.skipped++;
          continue;
        }
        const end = parseExcelDate(cellObj(ws, r, 4));
        const oldMarket = parseExcelNumber(cellObj(ws, r, 5), 'old_market');
        const incMarket = parseExcelNumber(cellObj(ws, r, 6), 'inc_market');
        const pctMarket = parseExcelNumber(cellObj(ws, r, 7), 'pct_market');
        const newMarket = parseExcelNumber(cellObj(ws, r, 8), 'new_market');
        const oldRetail = parseExcelNumber(cellObj(ws, r, 9), 'old_retail');
        const incRetail = parseExcelNumber(cellObj(ws, r, 10), 'inc_retail');
        const newRetail = parseExcelNumber(cellObj(ws, r, 11), 'new_retail');
        const pctRetail = parseExcelNumber(cellObj(ws, r, 12), 'pct_retail');
        const total = parseExcelNumber(cellObj(ws, r, 13), 'total_freight');
        const remarks = cellText(ws, r, 14);

        const flags: string[] = [];
        for (const x of [oldMarket, incMarket, pctMarket, newMarket, oldRetail, incRetail, newRetail, pctRetail, total]) {
          if (x.issue) flags.push(x.issue);
        }
        if (end.raw) {
          if (!end.parsed) flags.push(`INVALID DATE — End '${end.raw}' unparseable`);
          else if (end.parsed < start.parsed) flags.push(`INVALID DATE — End ${end.parsed} < Start ${start.parsed}`);
        }
        if (
          newMarket.value != null &&
          newRetail.value != null &&
          total.value != null &&
          Math.abs(total.value - (newMarket.value + newRetail.value)) > 0.5
        ) {
          flags.push(`TOTAL MISMATCH — total ${total.value} ≠ ${newMarket.value} + ${newRetail.value}`);
        }
        const flag = flags.join('; ');
        if (flags.length > 0) stats.flagged++;

        const now = new Date().toISOString();
        const existing = next.freightRates.find((f) => !f.deletedAt && f.effectiveDate === start.parsed);
        const sig = JSON.stringify([
          end.raw, oldMarket.value, incMarket.value, pctMarket.value, newMarket.value,
          oldRetail.value, incRetail.value, newRetail.value, pctRetail.value, total.value, remarks, flag,
        ]);

        if (existing) {
          const exSig = JSON.stringify([
            existing.periodEnd ?? '', existing.oldMarket ?? null, existing.incMarket ?? null,
            existing.pctMarket ?? null, existing.newMarket ?? null, existing.oldRetail ?? null,
            existing.incRetail ?? null, existing.newRetail ?? null, existing.pctRetail ?? null,
            existing.totalFreight ?? null, existing.remarks, existing.dataFlag,
          ]);
          if (sig === exSig) {
            stats.unchanged++;
          } else {
            Object.assign(existing, {
              periodEnd: end.raw,
              oldMarket: oldMarket.value,
              incMarket: incMarket.value,
              pctMarket: pctMarket.value,
              newMarket: newMarket.value,
              oldRetail: oldRetail.value,
              incRetail: incRetail.value,
              newRetail: newRetail.value,
              pctRetail: pctRetail.value,
              totalFreight: total.value,
              remarks,
              dataFlag: flag,
              sourceSheet: 'Freight',
              sourceRow: r,
              updatedAt: now,
              version: existing.version + 1,
            });
            stats.updated++;
          }
        } else {
          next.freightRates.push({
            id: allocateId(next),
            effectiveDate: start.parsed,
            periodEnd: end.raw,
            oldMarket: oldMarket.value,
            incMarket: incMarket.value,
            pctMarket: pctMarket.value,
            newMarket: newMarket.value,
            oldRetail: oldRetail.value,
            incRetail: incRetail.value,
            newRetail: newRetail.value,
            pctRetail: pctRetail.value,
            totalFreight: total.value,
            remarks,
            hsdBasisStatus: 'BASIS PENDING',
            sourceUrl: '',
            dataFlag: flag,
            sourceSheet: 'Freight',
            sourceRow: r,
            createdAt: now,
            updatedAt: now,
            version: 1,
          });
          stats.inserted++;
        }
      }
      sheets.push(stats);
    }

    // 2. HSD Fuel / Diesel sheet
    {
      const ws = wb.Sheets[hsdSheetName];
      const last = sheetLastRow(ws);
      const stats: SheetStats = { sheet: 'HSD Fuel', rowsExamined: 0, inserted: 0, updated: 0, unchanged: 0, flagged: 0, skipped: 0 };
      const occurrence = new Map<string, number>();

      for (let r = 3; r <= last; r++) {
        if (rowEmpty(ws, r, 3, 9)) continue;
        stats.rowsExamined++;

        const start = parseExcelDate(cellObj(ws, r, 3));
        if (!start.parsed) {
          stats.skipped++;
          continue;
        }
        const end = parseExcelDate(cellObj(ws, r, 4));
        const oldRate = parseExcelNumber(cellObj(ws, r, 5), 'old_rate');
        const newRate = parseExcelNumber(cellObj(ws, r, 6), 'new_rate');
        const inc = parseExcelNumber(cellObj(ws, r, 7), 'inc');
        const pct = parseExcelNumber(cellObj(ws, r, 8), 'pct');
        const remarks = cellText(ws, r, 9);

        const flags: string[] = [];
        for (const x of [oldRate, newRate, inc, pct]) {
          if (x.issue) flags.push(x.issue);
        }
        if (end.raw) {
          if (!end.parsed) flags.push(`INVALID DATE — End '${end.raw}' unparseable`);
          else if (end.parsed < start.parsed) flags.push(`INVALID DATE — End ${end.parsed} < Start ${start.parsed}`);
        }
        const dupKey = `${start.raw}|${end.raw}|${oldRate.value ?? ''}|${newRate.value ?? ''}`;
        const occ = (occurrence.get(dupKey) ?? 0) + 1;
        occurrence.set(dupKey, occ);
        if (occ > 1) flags.push(`DUPLICATE SOURCE (occurrence ${occ})`);
        const flag = flags.join('; ');
        if (flags.length > 0) stats.flagged++;

        const now = new Date().toISOString();
        const existing = next.hsdRates.find(
          (h) => !h.deletedAt && h.sourceSheet === 'HSD Fuel' && h.sourceRow === r,
        );
        const sig = JSON.stringify([
          start.parsed, end.parsed ?? end.raw, oldRate.value, newRate.value, inc.value, pct.value, remarks, flag,
        ]);

        if (existing) {
          const exSig = JSON.stringify([
            existing.startDate, existing.endDate ?? '', existing.oldRate ?? null, existing.newRate ?? null,
            existing.inc ?? null, existing.pct ?? null, existing.remarks, existing.dataFlag,
          ]);
          if (sig === exSig) {
            stats.unchanged++;
          } else {
            Object.assign(existing, {
              startDate: start.parsed,
              endDate: end.parsed ?? (end.raw || null),
              oldRate: oldRate.value,
              newRate: newRate.value,
              inc: inc.value,
              pct: pct.value,
              remarks,
              dataFlag: flag,
              updatedAt: now,
              version: existing.version + 1,
            });
            stats.updated++;
          }
        } else {
          next.hsdRates.push({
            id: allocateId(next),
            startDate: start.parsed,
            endDate: end.parsed ?? (end.raw || null),
            oldRate: oldRate.value,
            newRate: newRate.value,
            inc: inc.value,
            pct: pct.value,
            remarks,
            sourceUrl: '',
            dataFlag: flag,
            sourceSheet: 'HSD Fuel',
            sourceRow: r,
            createdAt: now,
            updatedAt: now,
            version: 1,
          });
          stats.inserted++;
        }
      }
      sheets.push(stats);
    }

    // 3. Daily Impact sheet (optional)
    if (dailySheetName) {
      const ws = wb.Sheets[dailySheetName];
      const last = sheetLastRow(ws);
      const stats: SheetStats = { sheet: 'Daily Impact', rowsExamined: 0, inserted: 0, updated: 0, unchanged: 0, flagged: 0, skipped: 0 };

      for (let r = 2; r <= last; r++) {
        if (rowEmpty(ws, r, 1, 13)) continue;
        stats.rowsExamined++;
        const date = parseExcelDate(cellObj(ws, r, 1));
        if (!date.parsed) {
          stats.skipped++;
          continue;
        }
        const diesel = parseExcelNumber(cellObj(ws, r, 2), 'diesel_rate');
        const current = parseExcelNumber(cellObj(ws, r, 3), 'current_rate');
        const mchg = parseExcelNumber(cellObj(ws, r, 4), 'market_change_pct');
        const mimp = parseExcelNumber(cellObj(ws, r, 5), 'market_impact_pct');
        const calcM = parseExcelNumber(cellObj(ws, r, 6), 'calculated_market');
        const cum = parseExcelNumber(cellObj(ws, r, 7), 'cumulative_change_pct');
        const rimp = parseExcelNumber(cellObj(ws, r, 8), 'retail_impact_pct');
        const calcR = parseExcelNumber(cellObj(ws, r, 9), 'calculated_retail');
        const rec = parseExcelNumber(cellObj(ws, r, 10), 'recommended');
        const impact = parseExcelNumber(cellObj(ws, r, 11), 'impact');
        const source = cellText(ws, r, 12);
        const status = cellText(ws, r, 13);

        const flags = [diesel, current, mchg, mimp, calcM, cum, rimp, calcR, rec, impact]
          .map((x) => x.issue)
          .filter((s): s is string => !!s);
        const flag = flags.join('; ');
        if (flags.length > 0) stats.flagged++;

        const now = new Date().toISOString();
        const existing = next.dailyImpact.find((d) => !d.deletedAt && d.impactDate === date.parsed);
        if (existing) {
          Object.assign(existing, {
            dieselRate: diesel.value ?? 0,
            currentRate: current.value ?? 0,
            marketChangePct: mchg.value,
            marketImpactPct: mimp.value,
            calculatedMarket: calcM.value,
            cumulativeChangePct: cum.value,
            retailImpactPct: rimp.value,
            calculatedRetail: calcR.value,
            recommended: rec.value,
            impact: impact.value,
            sourceUrl: source,
            status,
            dataFlag: flag,
            sourceSheet: 'Daily Impact',
            sourceRow: r,
            updatedAt: now,
            version: existing.version + 1,
          });
          stats.updated++;
        } else {
          next.dailyImpact.push({
            id: allocateId(next),
            impactDate: date.parsed,
            dieselRate: diesel.value ?? 0,
            currentRate: current.value ?? 0,
            marketChangePct: mchg.value,
            marketImpactPct: mimp.value,
            calculatedMarket: calcM.value,
            cumulativeChangePct: cum.value,
            retailImpactPct: rimp.value,
            calculatedRetail: calcR.value,
            recommended: rec.value,
            impact: impact.value,
            sourceUrl: source,
            status,
            dataFlag: flag,
            sourceSheet: 'Daily Impact',
            sourceRow: r,
            createdAt: now,
            updatedAt: now,
            version: 1,
          });
          stats.inserted++;
        }
      }
      sheets.push(stats);
    }

    const inserted = sheets.reduce((s, x) => s + x.inserted, 0);
    const updated = sheets.reduce((s, x) => s + x.updated, 0);
    const unchanged = sheets.reduce((s, x) => s + x.unchanged, 0);
    const flagged = sheets.reduce((s, x) => s + x.flagged, 0);
    const detail = sheets.map((s) => `${s.sheet}: ${s.inserted} new, ${s.updated} updated, ${s.unchanged} unchanged`).join(', ');

    next.importRuns.push({
      id: allocateId(next),
      startedAt,
      finishedAt: new Date().toISOString(),
      workbookName: file.name,
      status: 'ok',
      rowsInserted: inserted,
      rowsUpdated: updated,
      rowsUnchanged: unchanged,
      rowsFlagged: flagged,
      detail,
    });

    return {
      success: true,
      db: next,
      sheets,
      summary: `Import OK — ${detail}. Flagged: ${flagged}.`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    next.importRuns.push({
      id: allocateId(next),
      startedAt,
      finishedAt: new Date().toISOString(),
      workbookName: file.name,
      status: 'failed',
      rowsInserted: 0,
      rowsUpdated: 0,
      rowsUnchanged: 0,
      rowsFlagged: 0,
      error: message,
      detail: message,
    });
    return {
      success: false,
      db: next,
      sheets: [],
      error: message,
      summary: `Import FAILED — ${message}`,
    };
  }
}
