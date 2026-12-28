import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { CalculatorDraft, DatabaseState, FreightAuditItem } from '../types/models';
import {
  buildAuditRow,
  readDailyImpactReport,
  readFreightAuditSnapshot,
  softDeleteFreightByDate,
} from '../services/database';
import { APPROVED_DEFAULTS } from '../services/freightCalculator';
import {
  fmtDdMmmYy,
  fmtMoney,
  fmtN0,
  fmtNum,
  fmtPc,
  fmtPctFromFraction,
  parseFiniteNumber,
  sanitizeCsvTextCell,
} from '../utils/fmt';
import { ConfirmModal } from '../components/ConfirmModal';

interface DailyImpactSheetPageProps {
  db: DatabaseState;
  onUpdateDb: (next: DatabaseState) => void;
  onEditToCalculator: (draft: CalculatorDraft) => void;
}

const STATUS_OPTIONS = [
  'All',
  'Aligned',
  'Over Adjusted',
  'Under Adjusted',
  'Direction Mismatch',
  'Basis Pending',
];

const FUEL_OPTIONS = ['All', 'Increase', 'Decrease'];

function csvQuote(value: string): string {
  const safe = sanitizeCsvTextCell(value);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'Aligned':
      return 'bg-[#E6F4EF] text-[#146C52]';
    case 'Over Adjusted':
      return 'bg-[#F8EFE2] text-[#A9762F]';
    case 'Direction Mismatch':
      return 'bg-[#F8E9EC] text-[#A83246]';
    default:
      return 'bg-[#E8EEF8] text-[#1F4E79]';
  }
}

export const DailyImpactSheetPage: React.FC<DailyImpactSheetPageProps> = ({
  db,
  onUpdateDb,
  onEditToCalculator,
}) => {
  const [activeTab, setActiveTab] = useState<'sheet' | 'audit'>('sheet');

  // Audit filters
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('All');
  const [selectedStatus, setSelectedStatus] = useState('All');
  const [selectedFuel, setSelectedFuel] = useState('All');
  const [impactText, setImpactText] = useState('50');
  const [saveStatus, setSaveStatus] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<FreightAuditItem | null>(null);

  // Tab 1: 13-column Daily Impact Sheet (21-day window)
  const sheetData = useMemo(() => {
    const report = readDailyImpactReport(db, 21, false);
    const rows = report.rows.map((r) => ({
      date: r.date,
      diesel: fmtNum(r.dieselRate, 2),
      currentRate: fmtN0(APPROVED_DEFAULTS.currentTotal),
      marketChangePct: fmtPctFromFraction(r.calc.marketChangePct),
      marketImpactPct: fmtPctFromFraction(r.calc.marketImpactPct),
      calculatedMarket: fmtN0(r.calc.calculatedMarket),
      cumulativeChangePct: fmtPctFromFraction(r.calc.cumulativeChangePct),
      retailImpactPct: fmtPctFromFraction(r.calc.retailImpactPct),
      calculatedRetail: fmtN0(r.calc.calculatedRetail),
      recommended: fmtN0(r.calc.recommended),
      impact: fmtN0(r.calc.impact),
      impactNegative: r.calc.impact < 0,
      source: r.isCarryForward ? 'Carried forward' : 'PSO POL Archive',
      status: r.isCarryForward
        ? 'Carried forward (awaiting PSO update)'
        : 'Official PSO rate',
    }));
    return {
      rows,
      statusMessage:
        rows.length > 0
          ? `${rows.length}-day window (latest ${report.reportDate ?? '—'}, HSD ${
              report.latestDiesel != null ? fmtNum(report.latestDiesel, 2) : '—'
            })`
          : 'No HSD data — import the approved workbook from the Dashboard',
    };
  }, [db]);

  // Tab 2: Date wise Impact — Audit
  const parsedImpact = useMemo(() => {
    const v = parseFiniteNumber(impactText);
    return v != null && v >= 0 && v <= 100 ? v : 50;
  }, [impactText]);

  const auditSnapshot = useMemo(
    () => readFreightAuditSnapshot(db, parsedImpact),
    [db, parsedImpact],
  );

  const monthOptions = useMemo(() => {
    const set = new Set<string>();
    for (const f of auditSnapshot.freight) {
      if (f.date.length >= 7) set.add(f.date.slice(0, 7));
    }
    return ['All', ...Array.from(set).sort()];
  }, [auditSnapshot]);

  const auditRows = useMemo(() => {
    const combined = auditSnapshot.freight.map((item) => ({
      item,
      audit: buildAuditRow(item, parsedImpact),
    }));

    return combined.filter(({ item, audit }) => {
      if (fromDate && item.date < fromDate) return false;
      if (toDate && item.date > toDate) return false;
      if (selectedMonth !== 'All' && !item.date.startsWith(selectedMonth)) return false;
      if (selectedStatus !== 'All' && audit.status !== selectedStatus) return false;
      if (selectedFuel === 'Increase') {
        if (audit.hsdDiff == null || audit.hsdDiff <= 0) return false;
      } else if (selectedFuel === 'Decrease') {
        if (audit.hsdDiff == null || audit.hsdDiff >= 0) return false;
      }
      return true;
    });
  }, [auditSnapshot, parsedImpact, fromDate, toDate, selectedMonth, selectedStatus, selectedFuel]);

  const pendingCount = useMemo(
    () => auditSnapshot.freight.filter((f) => !f.basis).length,
    [auditSnapshot],
  );

  const resetFilters = () => {
    setFromDate('');
    setToDate('');
    setSelectedMonth('All');
    setSelectedStatus('All');
    setSelectedFuel('All');
    setImpactText('50');
  };

  const handleExportCsv = () => {
    const headers = [
      'Freight Date',
      'HSD Basis',
      'Old HSD',
      'Current HSD',
      'HSD Diff',
      'HSD %',
      'Old Freight',
      `${parsedImpact}% Impact`,
      'Expected Inc/Dec',
      'Expected New Freight',
      'Actual Freight',
      'Actual Inc/Dec',
      'Actual %',
      'Variance PP',
      'Status',
      'Recommendation / Note',
    ];
    const lines = [headers.map(csvQuote).join(',')];
    for (const { audit } of auditRows) {
      lines.push(
        [
          audit.date,
          audit.basisLabel,
          audit.oldHsd != null ? audit.oldHsd.toFixed(2) : '',
          audit.newHsd != null ? audit.newHsd.toFixed(2) : '',
          audit.hsdDiff != null ? audit.hsdDiff.toFixed(2) : '',
          audit.hsdPct != null ? audit.hsdPct.toFixed(2) : '',
          audit.oldFreight != null ? audit.oldFreight.toFixed(2) : '',
          audit.expectedPct != null ? audit.expectedPct.toFixed(2) : '',
          audit.expectedIncDec != null ? audit.expectedIncDec.toFixed(2) : '',
          audit.expectedNewFreight != null ? audit.expectedNewFreight.toFixed(2) : '',
          audit.actualFreight.toFixed(2),
          audit.actualIncDec != null ? audit.actualIncDec.toFixed(2) : '',
          audit.actualPct != null ? audit.actualPct.toFixed(2) : '',
          audit.variancePp != null ? audit.variancePp.toFixed(2) : '',
          audit.status,
          audit.status === 'Basis Pending'
            ? 'HSD revision basis pending — update via Calculator'
            : audit.note,
        ]
          .map(csvQuote)
          .join(','),
      );
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `date_wise_impact_audit_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setSaveStatus(`Exported ${auditRows.length} rows to CSV ✓`);
    setTimeout(() => setSaveStatus(''), 3000);
  };

  const handleEdit = (item: FreightAuditItem) => {
    onEditToCalculator({
      effectiveDate: item.date,
      oldDate: item.basis?.oldDate ?? null,
      newDate: item.basis?.newDate ?? null,
      oldHsd: item.basis?.oldHsd ?? null,
      newHsd: item.basis?.newHsd ?? null,
      oldFreight: item.oldFreight,
      actualFreight: item.newFreight,
      impactPct: parsedImpact,
    });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    onUpdateDb(softDeleteFreightByDate(db, deleteTarget.date));
    const msg = `Deleted freight revision ${deleteTarget.date}`;
    setDeleteTarget(null);
    setSaveStatus(msg);
    setTimeout(() => setSaveStatus(''), 3200);
  };

  const latestFreightItem =
    auditSnapshot.freight.length > 0
      ? auditSnapshot.freight[auditSnapshot.freight.length - 1]
      : null;

  return (
    <div className="space-y-3 px-4 py-3 md:px-6 md:py-4">
      {/* Tabs */}
      <div className="flex gap-1 border-b border-[#CDD2DF]">
        <button
          type="button"
          onClick={() => setActiveTab('sheet')}
          className={`cursor-pointer border-b-2 px-4 py-2 text-[13px] font-semibold transition-colors ${
            activeTab === 'sheet'
              ? 'border-[#16244A] bg-white text-[#16244A]'
              : 'border-transparent text-[#68708A] hover:text-[#16244A]'
          }`}
        >
          Daily Impact Sheet
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`cursor-pointer border-b-2 px-4 py-2 text-[13px] font-semibold transition-colors ${
            activeTab === 'audit'
              ? 'border-[#16244A] bg-white text-[#16244A]'
              : 'border-transparent text-[#68708A] hover:text-[#16244A]'
          }`}
        >
          Date wise Impact — Audit
        </button>
      </div>

      {/* TAB 1: Daily Impact Sheet */}
      {activeTab === 'sheet' && (
        <div className="space-y-3 pt-1">
          <div>
            <h2 className="font-serif-wt text-[21px] font-semibold text-[#1B2233]">
              Daily Impact Sheet
            </h2>
            <p className="mt-1 text-[12.5px] text-[#68708A]">
              Master workbook 13-column Daily Impact view — live calculated from engine (21-day
              approved window)
            </p>
            <p className="mt-1 text-[11.5px] text-[#68708A]">{sheetData.statusMessage}</p>
          </div>

          <div className="overflow-auto rounded-lg border border-[#E1E4EC] bg-white max-h-[640px]">
            <table className="w-full min-w-[1460px] border-collapse text-left">
              <thead className="sticky top-0 z-10 border-b border-[#CDD2DF] bg-[#F7F8FB] text-[10px] font-semibold text-[#68708A]">
                <tr>
                  <th className="px-2.5 py-2.5">DATE</th>
                  <th className="px-2.5 py-2.5 text-right">DIESEL RS/L</th>
                  <th className="px-2.5 py-2.5 text-right">CURRENT RATE</th>
                  <th className="px-2.5 py-2.5 text-right">MARKET CHANGE %</th>
                  <th className="px-2.5 py-2.5 text-right">MARKET IMPACT %</th>
                  <th className="px-2.5 py-2.5 text-right">CALC. MARKET</th>
                  <th className="px-2.5 py-2.5 text-right">CUMULATIVE %</th>
                  <th className="px-2.5 py-2.5 text-right">RETAIL IMPACT %</th>
                  <th className="px-2.5 py-2.5 text-right">CALC. RETAIL</th>
                  <th className="px-2.5 py-2.5 text-right">RECOMMENDED</th>
                  <th className="px-2.5 py-2.5 text-right">IMPACT</th>
                  <th className="px-2.5 py-2.5">SOURCE</th>
                  <th className="px-2.5 py-2.5">STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E1E4EC] text-[11.5px]">
                {sheetData.rows.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="px-4 py-8 text-center text-[#9AA1B5]">
                      No HSD data available yet. Import the master workbook or sync PSO rates on the
                      Dashboard.
                    </td>
                  </tr>
                ) : (
                  sheetData.rows.map((r) => (
                    <tr key={r.date} className="hover:bg-[#F7F8FB]">
                      <td className="px-2.5 py-2 whitespace-nowrap font-medium">{r.date}</td>
                      <td className="font-mono-wt px-2.5 py-2 text-right">{r.diesel}</td>
                      <td className="font-mono-wt px-2.5 py-2 text-right">{r.currentRate}</td>
                      <td className="font-mono-wt px-2.5 py-2 text-right">{r.marketChangePct}</td>
                      <td className="font-mono-wt px-2.5 py-2 text-right">{r.marketImpactPct}</td>
                      <td className="font-mono-wt px-2.5 py-2 text-right">{r.calculatedMarket}</td>
                      <td className="font-mono-wt px-2.5 py-2 text-right">
                        {r.cumulativeChangePct}
                      </td>
                      <td className="font-mono-wt px-2.5 py-2 text-right">{r.retailImpactPct}</td>
                      <td className="font-mono-wt px-2.5 py-2 text-right">{r.calculatedRetail}</td>
                      <td className="font-mono-wt px-2.5 py-2 text-right font-semibold">
                        {r.recommended}
                      </td>
                      <td
                        className={`font-mono-wt px-2.5 py-2 text-right font-semibold ${
                          r.impactNegative ? 'text-[#A83246]' : 'text-[#146C52]'
                        }`}
                      >
                        {r.impact}
                      </td>
                      <td className="px-2.5 py-2 text-[#68708A] whitespace-nowrap">{r.source}</td>
                      <td className="px-2.5 py-2 text-[#68708A] whitespace-nowrap">{r.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Date wise Impact — Audit */}
      {activeTab === 'audit' && (
        <div className="space-y-4 pt-1">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-serif-wt text-[21px] font-semibold text-[#1B2233]">
                Date wise impact
              </h2>
              <p className="mt-1 text-[12.5px] text-[#68708A]">
                Formula: HSD % change × {parsedImpact}% = expected freight % change
              </p>
              <p className="mt-0.5 text-[11.5px] text-[#68708A]">
                Showing {auditRows.length} of {auditSnapshot.freight.length} freight revisions
                (tolerance ±0.50pp)
              </p>
            </div>
            <button
              type="button"
              onClick={resetFilters}
              className="cursor-pointer rounded-md border border-[#CDD2DF] bg-white px-3.5 py-1.5 text-[12px] font-semibold text-[#16244A] hover:border-[#16244A]"
            >
              Reset filters
            </button>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-[#E1E4EC] bg-white md:grid-cols-4">
            <div className="border-b border-r border-[#E1E4EC] px-4 py-3 md:border-b-0">
              <div className="text-[11px] font-medium text-[#68708A]">LATEST FREIGHT</div>
              <div className="font-serif-wt mt-1 text-[22px] font-semibold text-[#16244A]">
                {auditSnapshot.latestFreight != null
                  ? fmtMoney(auditSnapshot.latestFreight)
                  : '—'}
              </div>
            </div>
            <div className="border-b border-[#E1E4EC] px-4 py-3 md:border-b-0 md:border-r">
              <div className="text-[11px] font-medium text-[#68708A]">CURRENT HSD RATE</div>
              <div className="font-serif-wt mt-1 text-[22px] font-semibold text-[#16244A]">
                {auditSnapshot.latestHsd != null ? fmtMoney(auditSnapshot.latestHsd) : '—'}
              </div>
            </div>
            <div className="border-r border-[#E1E4EC] px-4 py-3">
              <div className="text-[11px] font-medium text-[#68708A]">RECOMMENDED FREIGHT</div>
              <div className="font-serif-wt mt-1 text-[22px] font-semibold text-[#146C52]">
                {auditSnapshot.recommendedFreight != null
                  ? fmtMoney(auditSnapshot.recommendedFreight)
                  : '—'}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-[#68708A]">
                ADJUSTMENT VS CURRENT FREIGHT
              </div>
              <div className="font-serif-wt mt-1 text-[22px] font-semibold text-[#16244A]">
                {auditSnapshot.adjustmentVsCurrent != null
                  ? `${auditSnapshot.adjustmentVsCurrent >= 0 ? '+' : ''}${fmtMoney(
                      auditSnapshot.adjustmentVsCurrent,
                    )}`
                  : '—'}
              </div>
            </div>
          </div>

          {/* Recommendation Trail */}
          <div className="rounded-lg border border-[#E1E4EC] bg-white px-4 py-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#68708A]">
              RECOMMENDATION TRAIL — DATE-BY-DATE SINCE THE LAST FREIGHT CHANGE
            </div>
            <p className="mt-1 mb-2.5 text-[12px] text-[#68708A]">
              {auditSnapshot.baselineDate && auditSnapshot.baselineHsdRef != null
                ? `Baseline: ${fmtDdMmmYy(auditSnapshot.baselineDate)} freight ${fmtMoney(
                    auditSnapshot.baselineFreight ?? 0,
                  )} @ HSD ${fmtNum(auditSnapshot.baselineHsdRef, 2)}`
                : 'No baseline revision available yet.'}
            </p>
            <div className="max-h-[260px] overflow-auto rounded border border-[#E1E4EC]">
              <table className="w-full min-w-[600px] border-collapse text-left">
                <thead className="sticky top-0 border-b border-[#CDD2DF] bg-[#F7F8FB] text-[10px] font-semibold text-[#68708A]">
                  <tr>
                    <th className="px-3 py-2">HSD READING DATE</th>
                    <th className="px-3 py-2 text-right">CURRENT HSD</th>
                    <th className="px-3 py-2 text-right">HSD % CHANGE VS LAST FREIGHT</th>
                    <th className="px-3 py-2 text-right">RECOMMENDED FREIGHT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E1E4EC] text-[12px]">
                  {auditSnapshot.trail.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-5 text-center text-[#9AA1B5]">
                        No newer HSD readings after the latest freight revision.
                      </td>
                    </tr>
                  ) : (
                    auditSnapshot.trail.map((t) => (
                      <tr key={t.date} className="hover:bg-[#FAFBFD]">
                        <td className="px-3 py-1.5">{fmtDdMmmYy(t.date)}</td>
                        <td className="font-mono-wt px-3 py-1.5 text-right">
                          {fmtNum(t.currentHsd, 2)}
                        </td>
                        <td
                          className={`font-mono-wt px-3 py-1.5 text-right font-semibold ${
                            t.changePct < 0 ? 'text-[#A83246]' : 'text-[#146C52]'
                          }`}
                        >
                          {fmtPc(t.changePct)}
                        </td>
                        <td className="font-mono-wt px-3 py-1.5 text-right font-semibold">
                          {fmtMoney(t.recommended)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Filters */}
          <div className="rounded-lg border border-[#E1E4EC] bg-white px-4 py-3.5">
            <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-[#68708A]">
              FILTERS
            </div>
            <div className="grid grid-cols-2 gap-2.5 md:grid-cols-6">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#68708A]">
                  From date
                </label>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#68708A]">To date</label>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Month</label>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12px]"
                >
                  {monthOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Status</label>
                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12px]"
                >
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#68708A]">
                  Fuel movement
                </label>
                <select
                  value={selectedFuel}
                  onChange={(e) => setSelectedFuel(e.target.value)}
                  className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12px]"
                >
                  {FUEL_OPTIONS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#68708A]">
                  Formula impact %
                </label>
                <input
                  type="text"
                  value={impactText}
                  onChange={(e) => setImpactText(e.target.value)}
                  className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12px]"
                />
              </div>
            </div>
          </div>

          {/* 17-Column Audit Table */}
          <div className="rounded-lg border border-[#E1E4EC] bg-white px-4 py-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#68708A]">
                DATE WISE FORMULA IMPACT
              </div>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={auditRows.length === 0}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#CDD2DF] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#16244A] hover:border-[#16244A] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </div>
            <div className="max-h-[540px] overflow-auto rounded border border-[#E1E4EC]">
              <table className="w-full min-w-[1860px] border-collapse text-left">
                <thead className="sticky top-0 z-10 border-b border-[#CDD2DF] bg-[#F7F8FB] text-[10px] font-semibold text-[#68708A]">
                  <tr>
                    <th className="px-2.5 py-2">FREIGHT DATE</th>
                    <th className="px-2.5 py-2">HSD BASIS</th>
                    <th className="px-2.5 py-2 text-right">OLD HSD</th>
                    <th className="px-2.5 py-2 text-right">CURRENT HSD</th>
                    <th className="px-2.5 py-2 text-right">HSD DIFF.</th>
                    <th className="px-2.5 py-2 text-right">HSD %</th>
                    <th className="px-2.5 py-2 text-right">OLD FREIGHT</th>
                    <th className="px-2.5 py-2 text-right">{parsedImpact}% IMPACT</th>
                    <th className="px-2.5 py-2 text-right">EXPECTED INC/DEC</th>
                    <th className="px-2.5 py-2 text-right">EXPECTED NEW FREIGHT</th>
                    <th className="px-2.5 py-2 text-right">ACTUAL FREIGHT</th>
                    <th className="px-2.5 py-2 text-right">ACTUAL INC/DEC</th>
                    <th className="px-2.5 py-2 text-right">ACTUAL %</th>
                    <th className="px-2.5 py-2 text-right">VARIANCE PP</th>
                    <th className="px-2.5 py-2 text-right">STATUS</th>
                    <th className="px-2.5 py-2">RECOMMENDATION</th>
                    <th className="px-2.5 py-2 text-right">ACTIONS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E1E4EC] text-[11.5px]">
                  {auditRows.length === 0 ? (
                    <tr>
                      <td colSpan={17} className="px-4 py-8 text-center text-[#9AA1B5]">
                        No matching freight revisions found.
                      </td>
                    </tr>
                  ) : (
                    auditRows.map(({ item, audit }) => {
                      const isPending = audit.status === 'Basis Pending';
                      return (
                        <tr key={item.id} className="hover:bg-[#FAFBFD]">
                          <td className="px-2.5 py-2 whitespace-nowrap font-medium">
                            {audit.date}
                          </td>
                          <td className="px-2.5 py-2 whitespace-nowrap">{audit.basisLabel}</td>
                          <td className="font-mono-wt px-2.5 py-2 text-right">
                            {audit.oldHsd != null ? fmtNum(audit.oldHsd, 2) : '—'}
                          </td>
                          <td className="font-mono-wt px-2.5 py-2 text-right">
                            {audit.newHsd != null ? fmtNum(audit.newHsd, 2) : '—'}
                          </td>
                          <td
                            className={`font-mono-wt px-2.5 py-2 text-right ${
                              audit.hsdDiff != null && audit.hsdDiff < 0
                                ? 'text-[#A83246]'
                                : 'text-[#1B2233]'
                            }`}
                          >
                            {audit.hsdDiff != null ? fmtNum(audit.hsdDiff, 2) : '—'}
                          </td>
                          <td
                            className={`font-mono-wt px-2.5 py-2 text-right ${
                              audit.hsdPct != null && audit.hsdPct < 0
                                ? 'text-[#A83246]'
                                : 'text-[#1B2233]'
                            }`}
                          >
                            {audit.hsdPct != null ? fmtPc(audit.hsdPct) : '—'}
                          </td>
                          <td className="font-mono-wt px-2.5 py-2 text-right">
                            {audit.oldFreight != null ? fmtMoney(audit.oldFreight) : '—'}
                          </td>
                          <td className="font-mono-wt px-2.5 py-2 text-right">
                            {audit.expectedPct != null ? fmtPc(audit.expectedPct) : '—'}
                          </td>
                          <td className="font-mono-wt px-2.5 py-2 text-right">
                            {audit.expectedIncDec != null ? fmtMoney(audit.expectedIncDec) : '—'}
                          </td>
                          <td className="font-mono-wt px-2.5 py-2 text-right">
                            {audit.expectedNewFreight != null
                              ? fmtMoney(audit.expectedNewFreight)
                              : '—'}
                          </td>
                          <td className="font-mono-wt px-2.5 py-2 text-right font-semibold">
                            {fmtMoney(audit.actualFreight)}
                          </td>
                          <td className="font-mono-wt px-2.5 py-2 text-right">
                            {audit.actualIncDec != null ? fmtMoney(audit.actualIncDec) : '—'}
                          </td>
                          <td className="font-mono-wt px-2.5 py-2 text-right">
                            {audit.actualPct != null ? fmtPc(audit.actualPct) : '—'}
                          </td>
                          <td
                            className={`font-mono-wt px-2.5 py-2 text-right font-semibold ${
                              audit.variancePp != null && audit.variancePp < 0
                                ? 'text-[#A83246]'
                                : 'text-[#146C52]'
                            }`}
                          >
                            {audit.variancePp != null
                              ? `${audit.variancePp >= 0 ? '+' : ''}${audit.variancePp.toFixed(2)}pp`
                              : '—'}
                          </td>
                          <td className="px-2.5 py-2 text-right whitespace-nowrap">
                            <span
                              className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClass(
                                audit.status,
                              )}`}
                            >
                              {audit.status}
                            </span>
                          </td>
                          <td className="max-w-[280px] px-2.5 py-2 text-[11px] text-[#68708A]">
                            {isPending
                              ? 'HSD revision basis pending — click Edit to confirm in Calculator'
                              : audit.note}
                          </td>
                          <td className="px-2.5 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                onClick={() => handleEdit(item)}
                                className="cursor-pointer rounded border border-[#CDD2DF] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#16244A] hover:border-[#16244A]"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(item)}
                                className="cursor-pointer rounded border border-[#F8E9EC] bg-[#F8E9EC] px-2 py-0.5 text-[11px] font-semibold text-[#A83246] hover:border-[#A83246]"
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Notice */}
          <div className="rounded-lg border border-[#E5D2AE] bg-[#F4ECDF] px-4 py-3 text-[12.5px] text-[#4A3A1E]">
            {latestFreightItem ? (
              <span>
                <span className="font-serif-wt font-semibold">
                  Latest revision ({fmtDdMmmYy(latestFreightItem.date)}) —{' '}
                </span>
                {fmtMoney(latestFreightItem.newFreight)} actual freight.{' '}
                {pendingCount > 0 ? (
                  <>
                    <strong>{pendingCount}</strong> revision(s) still marked{' '}
                    <strong>Basis Pending</strong> — click Edit on any row to confirm its HSD basis
                    in the Calculator.
                  </>
                ) : (
                  <>
                    All HSD revision bases are <strong>CONFIRMED</strong>. Use Calculator to add new
                    revisions.
                  </>
                )}
              </span>
            ) : (
              <span>No freight revisions in database yet. Import the workbook or use Calculator.</span>
            )}
            {saveStatus && (
              <div className="mt-1.5 text-[12px] font-semibold text-[#146C52]">{saveStatus}</div>
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        open={deleteTarget != null}
        title="Delete Confirm - Cross Check"
        message={
          deleteTarget
            ? `Do you really want to DELETE freight revision ${deleteTarget.date}?\n\nActual Freight: ${fmtMoney(
                deleteTarget.newFreight,
              )}`
            : ''
        }
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
