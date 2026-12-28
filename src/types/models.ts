export type MenuName =
  | 'Dashboard'
  | 'Calculator'
  | 'Freight Rates'
  | 'Fuel / Diesel'
  | 'Freight Recommendation'
  | 'Daily Impact'
  | 'Freight Impact'
  | 'Reports'
  | 'Email'
  | 'Automation'
  | 'Settings'
  | 'Backup';

export interface MenuItem {
  name: MenuName;
  description: string;
}

export interface FreightRateRecord {
  id: number;
  effectiveDate: string; // YYYY-MM-DD
  periodEnd?: string | null;
  oldMarket?: number | null;
  incMarket?: number | null;
  pctMarket?: number | null;
  newMarket?: number | null;
  oldRetail?: number | null;
  incRetail?: number | null;
  newRetail?: number | null;
  pctRetail?: number | null;
  totalFreight?: number | null;
  remarks: string;
  hsdBasisStatus: 'CONFIRMED' | 'BASIS PENDING';
  hsdBasisStart?: string | null;
  hsdBasisEnd?: string | null;
  hsdBasisOldRate?: number | null;
  hsdBasisNewRate?: number | null;
  sourceUrl: string;
  dataFlag: string;
  sourceSheet: string;
  sourceRow?: number | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  deletedAt?: string | null;
}

export interface HsdRateRecord {
  id: number;
  startDate: string; // YYYY-MM-DD
  endDate?: string | null;
  oldRate?: number | null;
  newRate?: number | null;
  inc?: number | null;
  pct?: number | null; // fraction
  remarks: string;
  sourceUrl: string;
  dataFlag: string;
  sourceSheet: string;
  sourceRow?: number | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  deletedAt?: string | null;
}

export interface DailyImpactDbRecord {
  id: number;
  impactDate: string; // YYYY-MM-DD
  dieselRate: number;
  currentRate: number;
  marketChangePct?: number | null;
  marketImpactPct?: number | null;
  calculatedMarket?: number | null;
  cumulativeChangePct?: number | null;
  retailImpactPct?: number | null;
  calculatedRetail?: number | null;
  recommended?: number | null;
  impact?: number | null;
  sourceUrl: string;
  status: string;
  dataFlag: string;
  sourceSheet: string;
  sourceRow?: number | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  deletedAt?: string | null;
}

export interface FreightImpactSavedEntry {
  id: number;
  date: string; // YYYY-MM-DD
  tons: number;
  trips: number | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  deletedAt?: string | null;
}

export interface ImportRunRecord {
  id: number;
  startedAt: string;
  finishedAt: string;
  workbookName: string;
  status: 'ok' | 'failed';
  rowsInserted: number;
  rowsUpdated: number;
  rowsUnchanged: number;
  rowsFlagged: number;
  error?: string | null;
  detail: string;
}

export interface AuditLogEntry {
  id: number;
  ts: string;
  category: string;
  level: 'INFO' | 'ERROR';
  message: string;
}

export interface DatabaseState {
  nextId: number;
  freightRates: FreightRateRecord[];
  hsdRates: HsdRateRecord[];
  dailyImpact: DailyImpactDbRecord[];
  freightImpactDays: FreightImpactSavedEntry[];
  importRuns: ImportRunRecord[];
  auditLog: AuditLogEntry[];
  settings: Record<string, string>;
}

export interface CalculatorDraft {
  effectiveDate?: string | null;
  oldDate?: string | null;
  newDate?: string | null;
  oldHsd?: number | null;
  newHsd?: number | null;
  oldFreight?: number | null;
  actualFreight?: number | null;
  impactPct?: number | null;
}

export interface FreightBasis {
  oldDate: string;
  newDate: string;
  oldHsd: number;
  newHsd: number;
  pct: number; // rounded 2dp percent
  label: string;
  source: string;
}

export interface FreightAuditItem {
  id: number;
  date: string;
  oldFreight: number | null;
  newFreight: number;
  newMarket: number | null;
  newRetail: number | null;
  note: string;
  basis: FreightBasis | null;
}

export interface HsdHistoryItem {
  id: number;
  start: string;
  end: string;
  oldHsd: number;
  newHsd: number;
  diff: number;
  pct: number; // percent units
  flag: string;
}

export interface TrailRow {
  date: string;
  currentHsd: number;
  changePct: number;
  recommended: number;
}

export interface FreightAuditSnapshot {
  freight: FreightAuditItem[];
  hsd: HsdHistoryItem[];
  baselineDate: string | null;
  baselineFreight: number | null;
  baselineHsdRef: number | null;
  trail: TrailRow[];
  latestFreight: number | null;
  latestHsd: number | null;
  recommendedFreight: number | null;
  adjustmentVsCurrent: number | null;
}

export interface FreightTripRow {
  truck: string;
  qty: number;
  date: string; // YYYY-MM-DD
  freight: number;
  sourceRow: number;
}

export interface FreightImpactMonth {
  year: number;
  month: number; // 1-12
  rowCount: number;
  label: string;
}

export interface FreightImpactImport {
  fileName: string;
  rows: FreightTripRow[];
  rowsRead: number;
  rowsSkipped: number;
  zeroQtyRows: number;
  duplicateLookingRows: number;
  warnings: string[];
  error?: string | null;
}

export interface FreightImpactDay {
  date: string;
  trips: number;
  tons: number;
  actualAmount: number;
  hsd: number | null;
  marketRate: number | null;
  retailRate: number | null;
  marketExpected: number | null;
  retailExpected: number | null;
  marketActual: number | null;
  retailActual: number | null;
  applicableRate: number | null;
  marketActualRate: number | null;
  retailActualRate: number | null;
  marketBase: number | null;
  marketDieselBase: number | null;
  retailBase: number | null;
  retailDieselBase: number | null;
  baselineRevision: string | null;
  actualRate: number;
  expectedRate: number | null;
  expectedAmount: number | null;
  difference: number | null;
  marketDifference: number | null;
  retailDifference: number | null;
}

export interface FreightImpactBaseline {
  from: string;
  to: string;
  marketBase: number;
  marketDieselBase: number;
  retailBase: number;
  retailDieselBase: number;
  revision: string | null;
}

export interface FreightImpactReport {
  year: number;
  month: number;
  monthLabel: string;
  days: FreightImpactDay[];
  splitAvailable: boolean;
  trips: number;
  tons: number;
  actualAmount: number;
  expectedAmount: number;
  difference: number;
  marketActual: number;
  retailActual: number;
  marketExpected: number;
  retailExpected: number;
  marketDifference: number;
  retailDifference: number;
  actualRate: number;
  baselines: FreightImpactBaseline[];
  missingHsdDates: string[];
}
