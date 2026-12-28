import {
  AuditLogEntry,
  DatabaseState,
  FreightAuditItem,
  FreightAuditSnapshot,
  FreightBasis,
  FreightImpactMonth,
  FreightImpactSavedEntry,
  HsdHistoryItem,
  TrailRow,
} from '../types/models';
import {
  APPROVED_DEFAULTS,
  calculateRecommendation,
  classifyAuditPp,
  RecommendationResult,
} from './freightCalculator';
import { addDaysIso, fmtDdMmmYy, fmtDdMmmYyyy, formatMonthLabel, parseIsoParts, round2, todayIso } from '../utils/fmt';

const STORAGE_KEY = 'bgl_freight_fuel_db_v1';
const PSO_SOURCE_URL = 'https://psopk.com/fuel-prices/pol/archives';
const MAX_RATE_JUMP_FRACTION = 0.15;
const FUTURE_DATE_LIMIT_DAYS = 1;

/** Management-supplied legacy basis map from FreightAuditReader.cs (approved reference). */
const LEGACY_BASIS: Record<string, { oldDate: string; newDate: string; oldH: number; newH: number }> = {
  '2026-07-19': { oldDate: '2026-07-18', newDate: '2026-07-21', oldH: 323.3, newH: 354.35 },
  '2026-07-25': { oldDate: '2026-07-22', newDate: '2026-07-24', oldH: 354.35, newH: 378.66 },
  '2026-08-03': { oldDate: '2026-07-24', newDate: '2026-08-01', oldH: 378.66, newH: 392.38 },
  '2026-08-17': { oldDate: '2026-08-01', newDate: '2026-08-17', oldH: 392.38, newH: 383.95 },
  '2026-08-23': { oldDate: '2026-08-17', newDate: '2026-08-24', oldH: 383.95, newH: 368.29 },
};

export function createEmptyDatabase(): DatabaseState {
  return {
    nextId: 1,
    freightRates: [],
    hsdRates: [],
    dailyImpact: [],
    freightImpactDays: [],
    importRuns: [],
    auditLog: [],
    settings: {},
  };
}

export function loadDatabase(): DatabaseState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyDatabase();
    const parsed = JSON.parse(raw) as Partial<DatabaseState>;
    return {
      nextId: typeof parsed.nextId === 'number' ? parsed.nextId : 1,
      freightRates: Array.isArray(parsed.freightRates) ? parsed.freightRates : [],
      hsdRates: Array.isArray(parsed.hsdRates) ? parsed.hsdRates : [],
      dailyImpact: Array.isArray(parsed.dailyImpact) ? parsed.dailyImpact : [],
      freightImpactDays: Array.isArray(parsed.freightImpactDays) ? parsed.freightImpactDays : [],
      importRuns: Array.isArray(parsed.importRuns) ? parsed.importRuns : [],
      auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : [],
      settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
    };
  } catch {
    return createEmptyDatabase();
  }
}

export function saveDatabase(db: DatabaseState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

export function allocateId(db: DatabaseState): number {
  const id = db.nextId;
  db.nextId += 1;
  return id;
}

export function appendAudit(
  db: DatabaseState,
  category: string,
  level: 'INFO' | 'ERROR',
  message: string,
): void {
  const entry: AuditLogEntry = {
    id: allocateId(db),
    ts: new Date().toISOString(),
    category,
    level,
    message,
  };
  db.auditLog.push(entry);
  if (db.auditLog.length > 500) {
    db.auditLog = db.auditLog.slice(-500);
  }
}

// =========================================================================
// Readers
// =========================================================================

export interface DashboardStats {
  freightCount: number;
  hsdCount: number;
  dailyCount: number;
  flaggedCount: number;
  latestFreight: string;
  latestHsd: string;
  latestFreightDateValue: string | null;
  latestFreightTotal: number | null;
  latestFreightMarket: number | null;
  latestFreightRetail: number | null;
  latestHsdRateValue: number | null;
  latestHsdDateRaw: string;
  psoSyncStatus: string;
  lastImport: string;
}

export function readDashboardStats(db: DatabaseState): DashboardStats {
  const activeFreight = db.freightRates.filter((r) => !r.deletedAt);
  const activeHsd = db.hsdRates.filter((r) => !r.deletedAt);
  const activeDaily = db.dailyImpact.filter((r) => !r.deletedAt);

  const flaggedCount =
    activeFreight.filter((r) => r.dataFlag.trim().length > 0).length +
    activeHsd.filter((r) => r.dataFlag.trim().length > 0).length +
    activeDaily.filter((r) => r.dataFlag.trim().length > 0).length;

  const latestF = [...activeFreight]
    .filter((r) => r.totalFreight != null && Number.isFinite(r.totalFreight))
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.id - a.id)[0] ?? null;

  const latestH = [...activeHsd]
    .filter((r) => r.newRate != null && Number.isFinite(r.newRate))
    .sort((a, b) => (b.endDate || b.startDate).localeCompare(a.endDate || a.startDate) || b.id - a.id)[0] ?? null;

  // Chain-fill market/retail for latest freight if blank
  let latestMarket = latestF?.newMarket ?? null;
  let latestRetail = latestF?.newRetail ?? null;
  if (latestF) {
    const ordered = [...activeFreight]
      .filter((r) => r.effectiveDate <= latestF.effectiveDate)
      .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id - b.id);
    let m: number | null = null;
    let rt: number | null = null;
    for (const r of ordered) {
      if (r.newMarket != null && r.newMarket > 0) m = r.newMarket;
      if (r.newRetail != null && r.newRetail > 0) rt = r.newRetail;
    }
    latestMarket = m;
    latestRetail = rt;
  }

  const lastRun = db.importRuns.length > 0 ? db.importRuns[db.importRuns.length - 1] : null;
  const lastImport = lastRun
    ? `${fmtDdMmmYy(lastRun.startedAt.slice(0, 10))} — ${lastRun.status.toUpperCase()} (${lastRun.rowsInserted} new, ${lastRun.rowsUpdated} updated, ${lastRun.rowsFlagged} flagged)`
    : 'No workbook imported yet';

  const syncAt = db.settings.pso_last_sync_at;
  const syncRes = db.settings.pso_last_sync_result;
  const psoSyncStatus = syncAt
    ? `${syncRes ?? 'OK'} (${fmtDdMmmYy(syncAt.slice(0, 10))})`
    : 'Not synced yet — click PSO SYNC NOW';

  const latestHsdDateRaw = latestH ? fmtDdMmmYy(latestH.endDate || latestH.startDate) : '—';

  return {
    freightCount: activeFreight.length,
    hsdCount: activeHsd.length,
    dailyCount: activeDaily.length,
    flaggedCount,
    latestFreight: latestF ? `Rs ${latestF.totalFreight!.toLocaleString('en-US')}/T (${fmtDdMmmYy(latestF.effectiveDate)})` : '—',
    latestHsd: latestH ? `${latestHsdDateRaw} — Rs ${latestH.newRate!.toFixed(2)}/L` : '—',
    latestFreightDateValue: latestF?.effectiveDate ?? null,
    latestFreightTotal: latestF?.totalFreight ?? null,
    latestFreightMarket: latestMarket,
    latestFreightRetail: latestRetail,
    latestHsdRateValue: latestH?.newRate ?? null,
    latestHsdDateRaw,
    psoSyncStatus,
    lastImport,
  };
}

function makeBasis(oldDate: string, newDate: string, oldH: number, newH: number, source: string): FreightBasis {
  return {
    oldDate,
    newDate,
    oldHsd: oldH,
    newHsd: newH,
    pct: round2(((newH - oldH) / oldH) * 100.0),
    label: `${fmtDdMmmYy(oldDate)} → ${fmtDdMmmYy(newDate)}`,
    source,
  };
}

export function effectiveHsdOn(db: DatabaseState, date: string): HsdHistoryItem | null {
  const rows = db.hsdRates
    .filter((r) => !r.deletedAt && r.newRate != null && r.newRate > 0)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id);

  let lastHsd: HsdHistoryItem | null = null;
  for (const r of rows) {
    const start = r.startDate;
    let end = r.endDate && parseIsoParts(r.endDate) ? r.endDate : start;
    if (end < start) end = start;
    const rate = r.newRate!;
    const oldRate = r.oldRate ?? 0;
    const diff = r.inc ?? rate - oldRate;
    const pctFrac = r.pct ?? (oldRate !== 0 ? (rate - oldRate) / oldRate : 0);

    const item: HsdHistoryItem = {
      id: r.id,
      start,
      end,
      oldHsd: oldRate,
      newHsd: rate,
      diff,
      pct: pctFrac * 100.0,
      flag: r.dataFlag || '',
    };

    if (start <= date && date <= end) {
      return item;
    }
    if (end < date) {
      lastHsd = item;
    }
  }
  return lastHsd;
}

export function effectiveRateOn(db: DatabaseState, date: string): number | null {
  return effectiveHsdOn(db, date)?.newHsd ?? null;
}

export function readFreightAuditSnapshot(db: DatabaseState, impactPct = 50): FreightAuditSnapshot {
  const freightRows = db.freightRates
    .filter((r) => !r.deletedAt && r.totalFreight != null && Number.isFinite(r.totalFreight))
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id - b.id);

  const freight: FreightAuditItem[] = [];
  let prevTotal: number | null = null;
  let lastEffectiveRetail: number | null = null;

  for (const row of freightRows) {
    let basis: FreightBasis | null = null;
    if (
      row.hsdBasisStatus === 'CONFIRMED' &&
      row.hsdBasisStart &&
      row.hsdBasisEnd &&
      row.hsdBasisOldRate != null &&
      row.hsdBasisNewRate != null &&
      row.hsdBasisOldRate > 0
    ) {
      basis = makeBasis(
        row.hsdBasisStart,
        row.hsdBasisEnd,
        row.hsdBasisOldRate,
        row.hsdBasisNewRate,
        row.sourceSheet === 'Calculator' ? 'From Calculator' : 'Confirmed basis',
      );
    } else if (LEGACY_BASIS[row.effectiveDate]) {
      const l = LEGACY_BASIS[row.effectiveDate];
      basis = makeBasis(l.oldDate, l.newDate, l.oldH, l.newH, 'Management supplied');
    }

    if (row.newRetail != null && row.newRetail > 0) {
      lastEffectiveRetail = row.newRetail;
    }

    freight.push({
      id: row.id,
      date: row.effectiveDate,
      oldFreight: prevTotal,
      newFreight: row.totalFreight!,
      newMarket: row.newMarket ?? null,
      newRetail: lastEffectiveRetail,
      note: row.remarks || '',
      basis,
    });
    prevTotal = row.totalFreight!;
  }

  const hsdRows = db.hsdRates
    .filter((r) => !r.deletedAt && r.oldRate != null && r.newRate != null)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id);

  const hsd: HsdHistoryItem[] = hsdRows.map((r) => {
    const start = r.startDate;
    let end = r.endDate && parseIsoParts(r.endDate) ? r.endDate : start;
    if (end < start) end = start;
    const oldH = r.oldRate!;
    const newH = r.newRate!;
    const diff = r.inc ?? newH - oldH;
    const pctFrac = r.pct ?? (oldH !== 0 ? (newH - oldH) / oldH : 0);
    return {
      id: r.id,
      start,
      end,
      oldHsd: oldH,
      newHsd: newH,
      diff,
      pct: pctFrac * 100.0,
      flag: r.dataFlag || '',
    };
  });

  const baseline = freight.length > 0 ? freight[freight.length - 1] : null;
  let baselineDate: string | null = null;
  let baselineFreight: number | null = null;
  let baselineHsdRef: number | null = null;
  let recommendedFreight: number | null = null;
  let adjustmentVsCurrent: number | null = null;
  const trail: TrailRow[] = [];

  if (baseline) {
    baselineDate = baseline.date;
    baselineFreight = baseline.newFreight;
    baselineHsdRef = baseline.basis?.newHsd ?? hsdAsOf(hsd, baseline.date);

    if (baselineHsdRef != null && baselineHsdRef > 0) {
      const afterRows = hsd
        .filter((x) => x.end > baseline.date)
        .sort((a, b) => a.end.localeCompare(b.end));
      for (const x of afterRows) {
        const changePct = ((x.newHsd - baselineHsdRef) / baselineHsdRef) * 100.0;
        const rec = baseline.newFreight + (baseline.newFreight * (changePct * (impactPct / 100.0))) / 100.0;
        trail.push({ date: x.end, currentHsd: x.newHsd, changePct, recommended: rec });
      }
      if (trail.length > 0) {
        recommendedFreight = trail[trail.length - 1].recommended;
        adjustmentVsCurrent = recommendedFreight - baseline.newFreight;
      } else {
        recommendedFreight = baseline.newFreight;
        adjustmentVsCurrent = 0;
      }
    }
  }

  return {
    freight,
    hsd,
    baselineDate,
    baselineFreight,
    baselineHsdRef,
    trail,
    latestFreight: freight.length > 0 ? freight[freight.length - 1].newFreight : null,
    latestHsd: hsd.length > 0 ? hsd[hsd.length - 1].newHsd : null,
    recommendedFreight,
    adjustmentVsCurrent,
  };
}

function hsdAsOf(hsd: HsdHistoryItem[], date: string): number | null {
  let best: number | null = null;
  let bestEnd = '';
  for (const x of hsd) {
    if (x.end <= date && x.end >= bestEnd) {
      bestEnd = x.end;
      best = x.newHsd;
    }
  }
  return best;
}

export interface AuditRow {
  date: string;
  basisLabel: string;
  oldHsd: number | null;
  newHsd: number | null;
  hsdDiff: number | null;
  hsdPct: number | null;
  oldFreight: number | null;
  expectedPct: number | null;
  expectedIncDec: number | null;
  expectedNewFreight: number | null;
  actualFreight: number;
  actualIncDec: number | null;
  actualPct: number | null;
  variancePp: number | null;
  status: string;
  note: string;
  basisSource: string;
}

export function buildAuditRow(f: FreightAuditItem, impactPct: number): AuditRow {
  if (!f.basis) {
    return {
      date: f.date,
      basisLabel: 'Pending',
      oldHsd: null,
      newHsd: null,
      hsdDiff: null,
      hsdPct: null,
      oldFreight: f.oldFreight,
      expectedPct: null,
      expectedIncDec: null,
      expectedNewFreight: null,
      actualFreight: f.newFreight,
      actualIncDec: null,
      actualPct: null,
      variancePp: null,
      status: 'Basis Pending',
      note: f.note,
      basisSource: '',
    };
  }

  const b = f.basis;
  const hp = b.pct;
  const ep = (hp * impactPct) / 100.0;
  const er = ((f.oldFreight ?? 0) * ep) / 100.0;
  const actual = f.newFreight - (f.oldFreight ?? 0);
  const ap = f.oldFreight && f.oldFreight > 0 ? (actual / f.oldFreight) * 100.0 : 0.0;

  return {
    date: f.date,
    basisLabel: b.label,
    oldHsd: b.oldHsd,
    newHsd: b.newHsd,
    hsdDiff: b.newHsd - b.oldHsd,
    hsdPct: hp,
    oldFreight: f.oldFreight,
    expectedPct: ep,
    expectedIncDec: er,
    expectedNewFreight: (f.oldFreight ?? 0) + er,
    actualFreight: f.newFreight,
    actualIncDec: actual,
    actualPct: ap,
    variancePp: ap - ep,
    status: classifyAuditPp(ap, ep),
    note: f.note,
    basisSource: b.source,
  };
}

// =========================================================================
// Daily Impact Reader
// =========================================================================

export interface DailyImpactRow {
  date: string;
  dieselRate: number;
  isCarryForward: boolean;
  calc: RecommendationResult;
}

export interface DailyImpactReport {
  reportDate: string | null;
  latestDiesel: number | null;
  windowDays: number;
  rows: DailyImpactRow[];
}

export function readDailyImpactReport(
  db: DatabaseState,
  windowDays = 21,
  carryForwardToToday = false,
): DailyImpactReport {
  const periods = db.hsdRates
    .filter((r) => !r.deletedAt && r.newRate != null && Number.isFinite(r.newRate) && r.newRate > 0)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id)
    .map((r) => {
      const start = r.startDate;
      let end = r.endDate && parseIsoParts(r.endDate) ? r.endDate : start;
      if (end < start) end = start;
      return { start, end, rate: r.newRate! };
    });

  if (periods.length === 0) {
    return { reportDate: null, latestDiesel: null, windowDays, rows: [] };
  }

  const first = periods.reduce((min, p) => (p.start < min ? p.start : min), periods[0].start);
  let latest = periods.reduce((max, p) => (p.end > max ? p.end : max), periods[0].end);
  if (carryForwardToToday) {
    const today = todayIso();
    if (today > latest) latest = today;
  }

  // Safety guard against extreme date ranges
  const rows: DailyImpactRow[] = [];
  let lastRate: number | null = null;
  let day = first;
  let guard = 0;
  while (day <= latest && guard < 3650) {
    guard++;
    let rate: number | null = null;
    let official = false;
    for (const p of periods) {
      if (p.start <= day && day <= p.end) {
        rate = p.rate;
        official = true;
        break;
      }
    }
    if (!official) rate = lastRate;
    if (rate != null) {
      lastRate = rate;
      rows.push({
        date: day,
        dieselRate: rate,
        isCarryForward: !official,
        calc: calculateRecommendation(rate, APPROVED_DEFAULTS),
      });
    }
    day = addDaysIso(day, 1);
  }

  const sliced = rows.length > windowDays ? rows.slice(rows.length - windowDays) : rows;
  const last = sliced[sliced.length - 1];
  return {
    reportDate: last?.date ?? null,
    latestDiesel: last?.dieselRate ?? null,
    windowDays,
    rows: sliced,
  };
}

// =========================================================================
// Writers (append-only, soft-delete, versioning)
// =========================================================================

export function addFreightRate(
  db: DatabaseState,
  effectiveDate: string,
  market: number,
  retail: number,
  remarks: string,
): DatabaseState {
  const next = structuredClone(db);
  const dup = next.freightRates.some((r) => !r.deletedAt && r.effectiveDate === effectiveDate);
  if (dup) {
    throw new Error(`${fmtDdMmmYyyy(effectiveDate)} already has a freight rate — use Edit on that entry.`);
  }
  const now = new Date().toISOString();
  next.freightRates.push({
    id: allocateId(next),
    effectiveDate,
    newMarket: market,
    newRetail: retail,
    totalFreight: market + retail,
    remarks: remarks ?? '',
    hsdBasisStatus: 'BASIS PENDING',
    sourceUrl: '',
    dataFlag: '',
    sourceSheet: 'Manual',
    createdAt: now,
    updatedAt: now,
    version: 1,
  });
  appendAudit(next, 'freight', 'INFO', `Freight rate added: ${effectiveDate} market ${market} retail ${retail}`);
  return next;
}

export function updateFreightRate(
  db: DatabaseState,
  id: number,
  effectiveDate: string,
  market: number,
  retail: number,
  remarks: string,
): DatabaseState {
  const next = structuredClone(db);
  const dup = next.freightRates.some((r) => !r.deletedAt && r.effectiveDate === effectiveDate && r.id !== id);
  if (dup) {
    throw new Error(`${fmtDdMmmYyyy(effectiveDate)} already has another entry — choose a different date.`);
  }
  const row = next.freightRates.find((r) => !r.deletedAt && r.id === id);
  if (!row) throw new Error('Entry not found or already deleted.');
  row.effectiveDate = effectiveDate;
  row.newMarket = market;
  row.newRetail = retail;
  row.totalFreight = market + retail;
  row.remarks = remarks ?? '';
  row.updatedAt = new Date().toISOString();
  row.version += 1;
  appendAudit(next, 'freight', 'INFO', `Freight rate updated: id ${id} → ${effectiveDate}`);
  return next;
}

export function softDeleteFreightByDate(db: DatabaseState, effectiveDate: string): DatabaseState {
  const next = structuredClone(db);
  const now = new Date().toISOString();
  for (const r of next.freightRates) {
    if (!r.deletedAt && r.effectiveDate === effectiveDate) {
      r.deletedAt = now;
      r.updatedAt = now;
      r.version += 1;
    }
  }
  appendAudit(next, 'freight', 'INFO', `Soft-deleted freight revision ${effectiveDate}`);
  return next;
}

export function addManualHsd(
  db: DatabaseState,
  start: string,
  end: string,
  oldHsd: number,
  newHsd: number,
): DatabaseState {
  const next = structuredClone(db);
  const now = new Date().toISOString();
  next.hsdRates.push({
    id: allocateId(next),
    startDate: start,
    endDate: end,
    oldRate: oldHsd,
    newRate: newHsd,
    inc: round2(newHsd - oldHsd),
    pct: oldHsd !== 0 ? (newHsd - oldHsd) / oldHsd : 0,
    remarks: '',
    sourceUrl: '',
    dataFlag: '',
    sourceSheet: 'Manual',
    createdAt: now,
    updatedAt: now,
    version: 1,
  });
  appendAudit(next, 'hsd', 'INFO', `HSD row added: ${start} → ${end}`);
  return next;
}

export function updateManualHsd(
  db: DatabaseState,
  id: number,
  start: string,
  end: string,
  oldHsd: number,
  newHsd: number,
): DatabaseState {
  const next = structuredClone(db);
  const row = next.hsdRates.find((r) => !r.deletedAt && r.id === id);
  if (!row) throw new Error('HSD entry not found or already deleted.');
  row.startDate = start;
  row.endDate = end;
  row.oldRate = oldHsd;
  row.newRate = newHsd;
  row.inc = round2(newHsd - oldHsd);
  row.pct = oldHsd !== 0 ? (newHsd - oldHsd) / oldHsd : 0;
  row.updatedAt = new Date().toISOString();
  row.version += 1;
  appendAudit(next, 'hsd', 'INFO', `HSD row updated: id ${id} → ${start} → ${end}`);
  return next;
}

export function softDeleteManualHsd(db: DatabaseState, id: number): DatabaseState {
  const next = structuredClone(db);
  const row = next.hsdRates.find((r) => !r.deletedAt && r.id === id);
  if (!row) throw new Error('HSD entry not found or already deleted.');
  const now = new Date().toISOString();
  row.deletedAt = now;
  row.updatedAt = now;
  row.version += 1;
  appendAudit(next, 'hsd', 'INFO', `HSD row soft-deleted: id ${id}`);
  return next;
}

export interface CalculatorSaveInput {
  effectiveDate: string;
  oldDate: string;
  newDate: string;
  oldHsd: number;
  newHsd: number;
  oldFreight: number;
  actualFreight: number;
  impactPct: number;
}

export function saveCalculatorEntry(
  db: DatabaseState,
  entry: CalculatorSaveInput,
): { db: DatabaseState; message: string } {
  const next = structuredClone(db);
  const now = new Date().toISOString();
  const label = `${fmtDdMmmYy(entry.oldDate)} → ${fmtDdMmmYy(entry.newDate)}`;
  const impactLabel =
    entry.impactPct === Math.floor(entry.impactPct)
      ? `${entry.impactPct}`
      : `${entry.impactPct.toFixed(2).replace(/\.?0+$/, '')}`;
  const note = `Saved from Calculator · HSD ${label} · ${impactLabel}% impact`;

  const existing = next.freightRates.find(
    (r) => !r.deletedAt && r.effectiveDate === entry.effectiveDate,
  );
  if (existing) {
    existing.totalFreight = entry.actualFreight;
    existing.remarks = note;
    existing.hsdBasisStatus = 'CONFIRMED';
    existing.hsdBasisStart = entry.oldDate;
    existing.hsdBasisEnd = entry.newDate;
    existing.hsdBasisOldRate = entry.oldHsd;
    existing.hsdBasisNewRate = entry.newHsd;
    existing.sourceSheet = 'Calculator';
    existing.updatedAt = now;
    existing.version += 1;
  } else {
    next.freightRates.push({
      id: allocateId(next),
      effectiveDate: entry.effectiveDate,
      totalFreight: entry.actualFreight,
      remarks: note,
      hsdBasisStatus: 'CONFIRMED',
      hsdBasisStart: entry.oldDate,
      hsdBasisEnd: entry.newDate,
      hsdBasisOldRate: entry.oldHsd,
      hsdBasisNewRate: entry.newHsd,
      sourceUrl: '',
      dataFlag: '',
      sourceSheet: 'Calculator',
      createdAt: now,
      updatedAt: now,
      version: 1,
    });
  }

  // HSD row is always brand-new append-only
  next.hsdRates.push({
    id: allocateId(next),
    startDate: entry.oldDate,
    endDate: entry.newDate,
    oldRate: entry.oldHsd,
    newRate: entry.newHsd,
    inc: round2(entry.newHsd - entry.oldHsd),
    pct: entry.oldHsd !== 0 ? (entry.newHsd - entry.oldHsd) / entry.oldHsd : 0,
    remarks: 'From Calculator',
    sourceUrl: '',
    dataFlag: '',
    sourceSheet: 'Calculator',
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  appendAudit(next, 'calculator', 'INFO', `Calculator saved: effective ${entry.effectiveDate}, HSD ${entry.oldHsd}→${entry.newHsd}`);
  return {
    db: next,
    message: `Saved ✓ — added to Freight & HSD History (${label})`,
  };
}

// =========================================================================
// Freight Impact manual daily entries
// =========================================================================

export function saveFreightImpactDay(
  db: DatabaseState,
  date: string,
  tons: number,
  trips: number | null,
): DatabaseState {
  const next = structuredClone(db);
  const now = new Date().toISOString();
  const existing = next.freightImpactDays.find((e) => !e.deletedAt && e.date === date);
  if (existing) {
    existing.tons = tons;
    existing.trips = trips;
    existing.updatedAt = now;
    existing.version += 1;
  } else {
    next.freightImpactDays.push({
      id: allocateId(next),
      date,
      tons,
      trips,
      createdAt: now,
      updatedAt: now,
      version: 1,
    });
  }
  return next;
}

export function updateFreightImpactDay(
  db: DatabaseState,
  id: number,
  date: string,
  tons: number,
  trips: number | null,
): DatabaseState {
  const next = structuredClone(db);
  const conflict = next.freightImpactDays.some((e) => !e.deletedAt && e.date === date && e.id !== id);
  if (conflict) {
    throw new Error('An entry already exists for this date — delete it first or choose another date.');
  }
  const existing = next.freightImpactDays.find((e) => !e.deletedAt && e.id === id);
  if (!existing) throw new Error('Entry not found.');
  existing.date = date;
  existing.tons = tons;
  existing.trips = trips;
  existing.updatedAt = new Date().toISOString();
  existing.version += 1;
  return next;
}

export function deleteFreightImpactDay(db: DatabaseState, id: number): DatabaseState {
  const next = structuredClone(db);
  const existing = next.freightImpactDays.find((e) => !e.deletedAt && e.id === id);
  if (existing) {
    existing.deletedAt = new Date().toISOString();
    existing.updatedAt = existing.deletedAt;
    existing.version += 1;
  }
  return next;
}

export function getSavedFreightImpactEntries(db: DatabaseState): FreightImpactSavedEntry[] {
  return db.freightImpactDays
    .filter((e) => !e.deletedAt)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function getSavedFreightImpactMonths(db: DatabaseState): FreightImpactMonth[] {
  const map = new Map<string, FreightImpactMonth>();
  for (const e of getSavedFreightImpactEntries(db)) {
    const p = parseIsoParts(e.date);
    if (!p) continue;
    const key = `${p.year}-${String(p.month).padStart(2, '0')}`;
    const existing = map.get(key);
    if (existing) {
      existing.rowCount += 1;
    } else {
      map.set(key, {
        year: p.year,
        month: p.month,
        rowCount: 1,
        label: formatMonthLabel(p.year, p.month),
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.year - b.year || a.month - b.month);
}

// =========================================================================
// PSO Rate Writer (append-only + sanity checks from PsoRateWriter.cs)
// =========================================================================

export interface PsoRateInput {
  effectiveFrom: string;
  rate: number;
}

export interface PsoSyncResultSummary {
  hsdRowsAdded: number;
  skippedBackdated: number;
  skippedMismatch: number;
  skippedSanity: number;
  latestEffectiveDate: string;
  latestRate: number | null;
  summary: string;
}

export function applyPsoRates(
  db: DatabaseState,
  rates: PsoRateInput[],
): { db: DatabaseState; result: PsoSyncResultSummary } {
  const next = structuredClone(db);
  const today = todayIso();
  const futureLimit = addDaysIso(today, FUTURE_DATE_LIMIT_DAYS);

  const active = next.hsdRates
    .filter((r) => !r.deletedAt && r.newRate != null && r.newRate > 0)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  const entries = new Map<string, number>();
  const rowByStart = new Map<string, typeof active[number]>();
  for (const r of active) {
    entries.set(r.startDate, r.newRate!);
    rowByStart.set(r.startDate, r);
  }

  let added = 0;
  let skippedBackdated = 0;
  let skippedMismatch = 0;
  let skippedSanity = 0;

  let mostRecent = entries.size > 0 ? Array.from(entries.keys()).sort().slice(-1)[0] : '';

  const sortedRates = [...rates].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  for (const rate of sortedRates) {
    const eff = rate.effectiveFrom;
    if (entries.has(eff)) {
      const existing = entries.get(eff)!;
      if (Math.abs(existing - rate.rate) > 0.001) {
        skippedMismatch++;
        appendAudit(next, 'pso_sync', 'ERROR', `PSO rate mismatch on ${eff}: archive ${rate.rate} vs DB ${existing}`);
      }
      continue;
    }

    if (mostRecent && eff < mostRecent) {
      skippedBackdated++;
      appendAudit(next, 'pso_sync', 'ERROR', `PSO backdated rate skipped (${eff} < latest ${mostRecent})`);
      continue;
    }

    const prevRate = mostRecent ? entries.get(mostRecent)! : rate.rate;
    if (mostRecent && prevRate > 0 && Math.abs(rate.rate - prevRate) / prevRate > MAX_RATE_JUMP_FRACTION) {
      skippedSanity++;
      appendAudit(next, 'pso_sync', 'ERROR', `PSO rate jump >15% rejected (${eff} = ${rate.rate} vs latest ${prevRate})`);
      continue;
    }

    if (eff > futureLimit) {
      skippedSanity++;
      appendAudit(next, 'pso_sync', 'ERROR', `PSO future-dated rate rejected (${eff} > ${futureLimit})`);
      continue;
    }

    if (mostRecent) {
      const prevRow = rowByStart.get(mostRecent);
      if (prevRow) {
        prevRow.endDate = addDaysIso(eff, -1);
        prevRow.updatedAt = new Date().toISOString();
        prevRow.version += 1;
      }
    }

    const now = new Date().toISOString();
    const newRow = {
      id: allocateId(next),
      startDate: eff,
      endDate: eff,
      oldRate: mostRecent ? prevRate : rate.rate,
      newRate: rate.rate,
      inc: mostRecent ? round2(rate.rate - prevRate) : 0,
      pct: mostRecent && prevRate !== 0 ? (rate.rate - prevRate) / prevRate : 0,
      remarks: `PSO POL Archive | ${PSO_SOURCE_URL}`,
      sourceUrl: PSO_SOURCE_URL,
      dataFlag: '',
      sourceSheet: 'PSO',
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    next.hsdRates.push(newRow);
    entries.set(eff, rate.rate);
    rowByStart.set(eff, newRow);
    mostRecent = eff;
    added++;
  }

  const latestRate = mostRecent ? entries.get(mostRecent) ?? null : null;
  const summary = `OK — ${added} HSD added, ${skippedBackdated} backdated skipped, ${skippedMismatch} mismatch skipped, ${skippedSanity} sanity rejected; latest ${mostRecent || '—'} = ${latestRate ?? '—'}`;
  next.settings.pso_last_sync_at = new Date().toISOString();
  next.settings.pso_last_sync_result = summary;
  if (mostRecent && latestRate != null) {
    next.settings.latest_effective_diesel_date = mostRecent;
    next.settings.latest_diesel_rate = String(latestRate);
  }
  appendAudit(next, 'pso_sync', 'INFO', summary);

  return {
    db: next,
    result: {
      hsdRowsAdded: added,
      skippedBackdated,
      skippedMismatch,
      skippedSanity,
      latestEffectiveDate: mostRecent,
      latestRate,
      summary,
    },
  };
}
