import React, { useMemo, useRef, useState } from 'react';
import { FolderOpen, RefreshCw } from 'lucide-react';
import { DatabaseState } from '../types/models';
import {
  applyPsoRates,
  effectiveRateOn,
  readDashboardStats,
} from '../services/database';
import {
  APPROVED_DEFAULTS,
  calculateRecommendation,
  CalculationSettings,
} from '../services/freightCalculator';
import { importApprovedWorkbook } from '../services/workbookImporter';
import { fmtDdMmmYyyy, fmtN0, fmtNum } from '../utils/fmt';

interface DashboardPageProps {
  db: DatabaseState;
  onUpdateDb: (next: DatabaseState) => void;
  setBusy: (busy: boolean, message?: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ db, onUpdateDb, setBusy }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [syncing, setSyncing] = useState(false);
  const [importSummary, setImportSummary] = useState('');
  const [statusMessage, setStatusMessage] = useState(() =>
    db.freightRates.some((r) => !r.deletedAt)
      ? 'Dashboard data loaded from local database'
      : 'Database is empty — import the approved workbook from the Dashboard',
  );

  const stats = useMemo(() => readDashboardStats(db), [db]);

  const panel = useMemo(() => {
    const s = APPROVED_DEFAULTS;
    if (stats.latestHsdRateValue == null) {
      return {
        cardLatestFreight: '—',
        cardCurrentHsd: '—',
        cardFormulaRetail: '—',
        cardRecommended: '—',
        calcLatestLocalFreight: '—',
        calcActualRetail: '—',
        calcActualTotal: '—',
        calcHsdAtRevision: '—',
        calcCurrentHsd: '—',
        calcFormulaRetail: '—',
        calcRecommendedFreight: '—',
        calcGapVsRecommended: '—',
        gapNegative: false,
      };
    }

    const rate = stats.latestHsdRateValue;
    const baseHsd = stats.latestFreightDateValue
      ? effectiveRateOn(db, stats.latestFreightDateValue)
      : null;

    const settings: CalculationSettings =
      baseHsd != null &&
      baseHsd > 0 &&
      stats.latestFreightTotal != null &&
      stats.latestFreightMarket != null &&
      stats.latestFreightRetail != null
        ? {
            marketDieselBase: baseHsd,
            marketRate: stats.latestFreightMarket,
            retailRate: stats.latestFreightRetail,
            retailBase: 500,
            retailDieselBase: 255.14,
            passThrough: s.passThrough,
            currentTotal: stats.latestFreightTotal,
          }
        : s;

    const rec = calculateRecommendation(rate, settings);
    const gap =
      stats.latestFreightTotal != null ? stats.latestFreightTotal - rec.recommended : null;

    const gapText =
      gap == null
        ? '—'
        : gap < 0
          ? `-Rs ${fmtN0(Math.abs(gap))}/T`
          : `Rs ${fmtN0(gap)}/T`;

    return {
      cardLatestFreight: `Rs ${fmtN0(settings.currentTotal)}/T`,
      cardCurrentHsd: `Rs ${fmtNum(rate, 2)}/L`,
      cardFormulaRetail: `Rs ${fmtN0(rec.calculatedRetail)}/T`,
      cardRecommended: `Rs ${fmtN0(rec.recommended)}/T`,
      calcLatestLocalFreight: `Rs ${fmtN0(settings.marketRate)}/T`,
      calcActualRetail: `Rs ${fmtN0(settings.retailRate)}/T`,
      calcActualTotal: `Rs ${fmtN0(settings.currentTotal)}/T`,
      calcHsdAtRevision:
        baseHsd != null && baseHsd > 0 && stats.latestFreightDateValue
          ? `${fmtDdMmmYyyy(stats.latestFreightDateValue)} - Rs ${fmtNum(baseHsd, 2)}/L`
          : `Rs ${fmtNum(settings.marketDieselBase, 2)}/L`,
      calcCurrentHsd: `${stats.latestHsdDateRaw} - Rs ${fmtNum(rate, 2)}/L`,
      calcFormulaRetail: `Rs ${fmtN0(rec.calculatedRetail)}/T`,
      calcRecommendedFreight: `Rs ${fmtN0(rec.recommended)}/T`,
      calcGapVsRecommended: gapText,
      gapNegative: gap != null && gap < 0,
    };
  }, [db, stats]);

  const handleSyncNow = async () => {
    if (syncing) return;
    setSyncing(true);
    setStatusMessage('Syncing PSO POL Archive...');
    try {
      const resp = await fetch('/api/pso/sync', { method: 'POST' });
      const data = (await resp.json()) as {
        ok: boolean;
        rates: { effectiveFrom: string; rate: number }[];
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setStatusMessage(`PSO sync failed: ${data.error ?? `HTTP ${resp.status}`}`);
        return;
      }
      if (!data.rates || data.rates.length === 0) {
        setStatusMessage('PSO page reachable, but no verified HSD rates could be parsed — DB untouched');
        return;
      }
      const { db: nextDb, result } = applyPsoRates(db, data.rates);
      onUpdateDb(nextDb);
      setStatusMessage(`PSO sync: ${result.summary}`);
    } catch (err) {
      setStatusMessage(`PSO sync failed: ${err instanceof Error ? err.message : 'Network error'}`);
    } finally {
      setSyncing(false);
    }
  };

  const handleWorkbookSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true, `Importing ${file.name}...`);
    setImportSummary('');
    try {
      const res = await importApprovedWorkbook(file, db);
      onUpdateDb(res.db);
      setImportSummary(res.summary);
      const examined = res.sheets.reduce((s, sh) => s + sh.rowsExamined, 0);
      setStatusMessage(
        res.success
          ? `Import complete (${examined} rows examined)`
          : 'Import failed — see summary above',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setImportSummary(`Import error — ${msg}`);
      setStatusMessage('Import error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3.5 px-6 py-4">
      {/* Header: logo + company + sync button */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#E1E4EC] bg-white px-[18px] py-3">
        <div className="flex items-center gap-3.5">
          <img
            src="/assets/company-logo.png"
            alt="Bridgeline Global Logistics"
            className="h-12 w-auto object-contain"
          />
          <div>
            <h2 className="font-serif-wt text-[15px] font-bold text-[#16244A]">
              Bridgeline Global Logistics Pvt Ltd
            </h2>
            <p className="mt-0.5 text-[11.5px] text-[#68708A]">
              BGL Freight &amp; Fuel Monitoring System — Dashboard
            </p>
          </div>
        </div>

        <div className="flex flex-col items-end">
          <button
            type="button"
            disabled={syncing}
            onClick={handleSyncNow}
            className="mb-1.5 inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#16244A] px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#223564] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'SYNCING...' : 'PSO SYNC NOW'}
          </button>
          <span className="text-[11.5px] text-[#68708A]">Management Report</span>
          <span className="text-[13px] font-semibold text-[#16244A]">{stats.latestHsd}</span>
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-[#E1E4EC] bg-white md:grid-cols-4">
        <div className="border-b border-r border-[#E1E4EC] px-[18px] py-3.5 md:border-b-0">
          <div className="text-[11px] font-medium text-[#68708A]">LATEST FREIGHT</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#16244A]">
            {panel.cardLatestFreight}
          </div>
        </div>
        <div className="border-b border-[#E1E4EC] px-[18px] py-3.5 md:border-b-0 md:border-r">
          <div className="text-[11px] font-medium text-[#68708A]">CURRENT HSD</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#16244A]">
            {panel.cardCurrentHsd}
          </div>
        </div>
        <div className="border-r border-[#E1E4EC] px-[18px] py-3.5">
          <div className="text-[11px] font-medium text-[#68708A]">RECOMMENDED FREIGHT</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#146C52]">
            {panel.cardRecommended}
          </div>
        </div>
        <div className="px-[18px] py-3.5">
          <div className="text-[11px] font-medium text-[#68708A]">GAP VS CURRENT</div>
          <div
            className={`font-serif-wt mt-1.5 text-[23px] font-semibold ${
              panel.gapNegative ? 'text-[#A83246]' : 'text-[#16244A]'
            }`}
          >
            {panel.calcGapVsRecommended}
          </div>
        </div>
      </div>

      {/* Freight Recommendation Snapshot */}
      <div className="rounded-lg border border-[#E1E4EC] bg-white px-[18px] py-3.5">
        <div className="mb-2.5 text-[11.5px] font-semibold uppercase tracking-wide text-[#68708A]">
          Freight Recommendation — Latest Snapshot
        </div>
        <div className="divide-y divide-[#F1F2F6] text-[12.5px]">
          {[
            ['Latest Local Freight', panel.calcLatestLocalFreight, 'text-[#16244A]'],
            ['Actual Retail Freight', panel.calcActualRetail, 'text-[#16244A]'],
            ['Actual Total Freight', panel.calcActualTotal, 'text-[#16244A]'],
            ['HSD at Latest Freight Revision', panel.calcHsdAtRevision, 'text-[#16244A]'],
            ['Current HSD', panel.calcCurrentHsd, 'text-[#16244A]'],
            ['Formula Retail', panel.calcFormulaRetail, 'text-[#16244A]'],
            ['Recommended Freight', panel.calcRecommendedFreight, 'text-[#146C52] font-bold'],
            [
              'Gap vs Recommended',
              panel.calcGapVsRecommended,
              panel.gapNegative ? 'text-[#A83246] font-bold' : 'text-[#146C52] font-bold',
            ],
          ].map(([label, value, colorClass]) => (
            <div key={label} className="flex items-center justify-between py-1.5">
              <span className={label === 'Recommended Freight' || label === 'Gap vs Recommended' ? 'font-semibold text-[#16244A]' : 'text-[#1B2233]'}>
                {label}
              </span>
              <span className={`font-mono-wt font-semibold ${colorClass}`}>{value}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Counts Row */}
      <div className="grid grid-cols-3 overflow-hidden rounded-lg border border-[#E1E4EC] bg-white">
        <div className="border-r border-[#E1E4EC] px-[18px] py-3.5">
          <div className="text-[11px] font-medium text-[#68708A]">FREIGHT REVISIONS</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#16244A]">
            {stats.freightCount}
          </div>
        </div>
        <div className="border-r border-[#E1E4EC] px-[18px] py-3.5">
          <div className="text-[11px] font-medium text-[#68708A]">HSD ENTRIES</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#16244A]">
            {stats.hsdCount}
          </div>
        </div>
        <div className="px-[18px] py-3.5">
          <div className="text-[11px] font-medium text-[#68708A]">DAILY IMPACT ROWS</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#16244A]">
            {stats.dailyCount}
          </div>
        </div>
      </div>

      {/* Health Row */}
      <div className="grid grid-cols-1 overflow-hidden rounded-lg border border-[#E1E4EC] bg-white md:grid-cols-3">
        <div className="border-b border-[#E1E4EC] px-[18px] py-3.5 md:border-b-0 md:border-r">
          <div className="text-[11px] font-medium text-[#68708A]">FLAGGED ROWS (REVIEW)</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#16244A]">
            {stats.flaggedCount}
          </div>
        </div>
        <div className="border-b border-[#E1E4EC] px-[18px] py-3.5 md:border-b-0 md:border-r">
          <div className="text-[11px] font-medium text-[#68708A]">PSO AUTO-SYNC</div>
          <div className="mt-1.5 text-[11.5px] leading-snug text-[#1B2233]">
            {stats.psoSyncStatus}
          </div>
        </div>
        <div className="px-[18px] py-3.5">
          <div className="text-[11px] font-medium text-[#68708A]">LAST IMPORT</div>
          <div className="mt-1.5 text-[11.5px] leading-snug text-[#1B2233]">
            {stats.lastImport}
          </div>
        </div>
      </div>

      {/* Approved Workbook Import */}
      <div className="rounded-lg border border-[#E1E4EC] bg-white px-[18px] py-3.5">
        <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-wide text-[#68708A]">
          Approved Workbook Import
        </div>
        <p className="mb-3 text-[11.5px] text-[#68708A]">
          The master workbook is imported read-only (Freight, HSD Fuel / Diesel, Daily Impact). Repeat imports are idempotent — no duplicates are created; anomalies are flagged.
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xlsm,.xls"
          onChange={handleWorkbookSelected}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-[#CDD2DF] bg-white px-4 py-2 text-[12.5px] font-semibold text-[#16244A] hover:border-[#16244A]"
        >
          <FolderOpen className="h-4 w-4" />
          Import Workbook...
        </button>
        {importSummary && (
          <p className="mt-2.5 text-[12px] text-[#1B2233]">{importSummary}</p>
        )}
      </div>

      <p className="px-0.5 text-[11.5px] text-[#68708A]">{statusMessage}</p>
    </div>
  );
};
