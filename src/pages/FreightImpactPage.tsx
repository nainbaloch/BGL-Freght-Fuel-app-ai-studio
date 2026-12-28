import React, { useMemo, useRef, useState } from 'react';
import { FileDown, FolderOpen, Printer } from 'lucide-react';
import {
  DatabaseState,
  FreightImpactImport,
  FreightImpactMonth,
  FreightImpactSavedEntry,
} from '../types/models';
import {
  deleteFreightImpactDay,
  getSavedFreightImpactEntries,
  getSavedFreightImpactMonths,
  saveFreightImpactDay,
  updateFreightImpactDay,
} from '../services/database';
import {
  buildFreightImpactReport,
  getImportMonths,
  readFreightImpactWorkbook,
} from '../services/freightImpactService';
import {
  fmtDdMmm,
  fmtDdMmmYy,
  fmtN0,
  fmtNum,
  fmtPkrPerTon,
  fmtRs0,
  parseFiniteNumber,
  todayIso,
} from '../utils/fmt';
import { ConfirmModal } from '../components/ConfirmModal';

interface FreightImpactPageProps {
  db: DatabaseState;
  onUpdateDb: (next: DatabaseState) => void;
  setBusy: (busy: boolean, message?: string) => void;
}

interface PeriodSummaryRow {
  from: string;
  to: string;
  days: number;
  tons: number;
  actualRate: number;
  expectedRate: number;
  actualAmount: number;
  expectedAmount: number;
  difference: number;
  marketActual: number;
  marketExpected: number;
  retailActual: number;
  retailExpected: number;
}

export const FreightImpactPage: React.FC<FreightImpactPageProps> = ({
  db,
  onUpdateDb,
  setBusy,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [imported, setImported] = useState<FreightImpactImport | null>(null);
  const [selectedMonthKey, setSelectedMonthKey] = useState('');
  const [showTrips, setShowTrips] = useState(false);
  const [showSplit, setShowSplit] = useState(false);
  const [pageSize, setPageSize] = useState<'A4 Landscape' | 'A3 Landscape'>('A4 Landscape');
  const [zoomPercent, setZoomPercent] = useState(100);
  const [statusMessage, setStatusMessage] = useState(
    'Add tonnage or import an Excel file to generate the report preview.',
  );

  // Manual entry form
  const [entryDate, setEntryDate] = useState(todayIso());
  const [entryTons, setEntryTons] = useState('');
  const [entryTrips, setEntryTrips] = useState('');
  const [entryError, setEntryError] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FreightImpactSavedEntry | null>(null);

  const savedEntries = useMemo(() => getSavedFreightImpactEntries(db), [db]);

  const months: FreightImpactMonth[] = useMemo(() => {
    const manualMonths = getSavedFreightImpactMonths(db);
    const importMonths = imported ? getImportMonths(imported) : [];
    const map = new Map<string, FreightImpactMonth>();
    for (const m of [...manualMonths, ...importMonths]) {
      const key = `${m.year}-${String(m.month).padStart(2, '0')}`;
      const existing = map.get(key);
      if (existing) {
        existing.rowCount += m.rowCount;
      } else {
        map.set(key, { ...m });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.year - b.year || a.month - b.month);
  }, [db, imported]);

  const activeMonth = useMemo(() => {
    if (months.length === 0) return null;
    const match = months.find(
      (m) => `${m.year}-${String(m.month).padStart(2, '0')}` === selectedMonthKey,
    );
    return match ?? months[months.length - 1];
  }, [months, selectedMonthKey]);

  const report = useMemo(() => {
    if (!activeMonth) return null;
    return buildFreightImpactReport(db, imported, activeMonth.year, activeMonth.month);
  }, [db, imported, activeMonth]);

  // Period summaries include only tons > 0 days (RULES.md #14)
  const periodSummaries = useMemo<PeriodSummaryRow[]>(() => {
    if (!report) return [];
    const activeDays = report.days.filter((d) => d.tons > 0);
    const groups: PeriodSummaryRow[] = [];

    for (const d of activeDays) {
      const keyActual = Math.round(d.actualRate * 100);
      const last = groups[groups.length - 1];
      if (last && Math.round(last.actualRate * 100) === keyActual) {
        last.to = d.date;
        last.days += 1;
        last.tons += d.tons;
        last.actualAmount += d.actualAmount;
        last.expectedAmount += d.expectedAmount ?? 0;
        last.difference += d.difference ?? 0;
        last.marketActual += d.marketActual ?? 0;
        last.marketExpected += d.marketExpected ?? 0;
        last.retailActual += d.retailActual ?? 0;
        last.retailExpected += d.retailExpected ?? 0;
        last.expectedRate = last.tons > 0 ? last.expectedAmount / last.tons : 0;
      } else {
        groups.push({
          from: d.date,
          to: d.date,
          days: 1,
          tons: d.tons,
          actualRate: d.actualRate,
          expectedRate: d.expectedRate ?? 0,
          actualAmount: d.actualAmount,
          expectedAmount: d.expectedAmount ?? 0,
          difference: d.difference ?? 0,
          marketActual: d.marketActual ?? 0,
          marketExpected: d.marketExpected ?? 0,
          retailActual: d.retailActual ?? 0,
          retailExpected: d.retailExpected ?? 0,
        });
      }
    }
    return groups;
  }, [report]);

  const handleSaveEntry = () => {
    setEntryError('');
    if (!entryDate) {
      setEntryError('Please select a date.');
      return;
    }
    const tons = parseFiniteNumber(entryTons);
    if (tons == null || tons <= 0) {
      setEntryError('Ton (MT) must be a positive number.');
      return;
    }
    let trips: number | null = null;
    if (entryTrips.trim().length > 0) {
      const t = parseFiniteNumber(entryTrips);
      if (t == null || t < 0) {
        setEntryError('Trips must be a valid non-negative number.');
        return;
      }
      trips = Math.round(t);
    }

    try {
      const next =
        editingId != null
          ? updateFreightImpactDay(db, editingId, entryDate, tons, trips)
          : saveFreightImpactDay(db, entryDate, tons, trips);
      onUpdateDb(next);
      setSelectedMonthKey(entryDate.slice(0, 7));
      setEntryTons('');
      setEntryTrips('');
      setEditingId(null);
      setStatusMessage(
        editingId != null
          ? `Updated tonnage entry for ${entryDate}.`
          : `Saved tonnage entry for ${entryDate}.`,
      );
    } catch (err) {
      setEntryError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleEditEntry = (entry: FreightImpactSavedEntry) => {
    setEditingId(entry.id);
    setEntryDate(entry.date);
    setEntryTons(String(entry.tons));
    setEntryTrips(entry.trips != null ? String(entry.trips) : '');
    setEntryError('');
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEntryTons('');
    setEntryTrips('');
    setEntryError('');
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    onUpdateDb(deleteFreightImpactDay(db, deleteTarget.id));
    if (editingId === deleteTarget.id) handleCancelEdit();
    setStatusMessage(`Deleted entry for ${deleteTarget.date}.`);
    setDeleteTarget(null);
  };

  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true, `Reading ${file.name}...`);
    try {
      const res = await readFreightImpactWorkbook(file);
      if (res.error) {
        setStatusMessage(res.error);
        return;
      }
      setImported(res);
      const impMonths = getImportMonths(res);
      if (impMonths.length > 0) {
        const last = impMonths[impMonths.length - 1];
        setSelectedMonthKey(`${last.year}-${String(last.month).padStart(2, '0')}`);
      }
      const warnText = res.warnings.length > 0 ? ` — ${res.warnings.join(' | ')}` : '';
      setStatusMessage(
        `Loaded ${res.rows.length} trip row(s) from ${res.fileName}${warnText}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const activeShowSplit = showSplit && Boolean(report?.splitAvailable);
  const paperWidthPx = pageSize === 'A3 Landscape' ? 1400 : 1080;

  return (
    <div className="grid grid-cols-1 gap-3 p-4 lg:grid-cols-[330px_1fr]">
      {/* Left sidebar controls (hidden on print) */}
      <div className="space-y-3 no-print">
        <div>
          <h2 className="font-serif-wt text-[21px] font-semibold text-[#1B2233]">Freight Impact</h2>
          <p className="mt-1 text-[12px] text-[#68708A]">
            Import an Excel file or add daily tonnage — a printable daywise report is generated.
          </p>
        </div>

        {/* 1. ADD TONNAGE */}
        <div className="rounded-lg border border-[#E1E4EC] bg-white p-3.5">
          <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-[#68708A]">
            1. ADD TONNAGE
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-[#68708A]">Date</label>
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="w-full rounded border border-[#CDD2DF] bg-white px-1.5 py-1 text-[11.5px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-[#68708A]">
                Ton (MT)
              </label>
              <input
                type="text"
                value={entryTons}
                onChange={(e) => setEntryTons(e.target.value)}
                placeholder="e.g. 240"
                className="w-full rounded border border-[#CDD2DF] bg-white px-1.5 py-1 text-[11.5px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-[#68708A]">Trips</label>
              <input
                type="text"
                value={entryTrips}
                onChange={(e) => setEntryTrips(e.target.value)}
                placeholder="Opt."
                title="Optional — shows in PDF only when 'Show trips' is ticked in REPORT"
                className="w-full rounded border border-[#CDD2DF] bg-white px-1.5 py-1 text-[11.5px]"
              />
            </div>
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveEntry}
              className="cursor-pointer rounded-md bg-[#16244A] px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-[#223564]"
            >
              {editingId != null ? 'Update entry' : 'Save entry'}
            </button>
            {editingId != null && (
              <button
                type="button"
                onClick={handleCancelEdit}
                className="cursor-pointer rounded-md border border-[#CDD2DF] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#16244A]"
              >
                Cancel edit
              </button>
            )}
          </div>
          {entryError && (
            <p className="mt-2 text-[11.5px] font-semibold text-[#A83246]">{entryError}</p>
          )}

          <div className="mt-3 mb-1.5 text-[10.5px] font-bold text-[#68708A]">SAVED ENTRIES</div>
          <div className="max-h-[190px] overflow-y-auto rounded border border-[#E1E4EC]">
            <table className="w-full border-collapse text-left text-[11.5px]">
              <thead className="sticky top-0 bg-[#F7F8FB] text-[10px] font-semibold text-[#68708A]">
                <tr>
                  <th className="px-2 py-1.5">Date</th>
                  <th className="px-1.5 py-1.5 text-right">MT</th>
                  <th className="px-1.5 py-1.5 text-right">Tr</th>
                  <th className="px-2 py-1.5 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E1E4EC]">
                {savedEntries.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-2 py-4 text-center text-[#9AA1B5]">
                      No manual entries
                    </td>
                  </tr>
                ) : (
                  savedEntries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-2 py-1 whitespace-nowrap">{entry.date}</td>
                      <td className="font-mono-wt px-1.5 py-1 text-right">
                        {fmtNum(entry.tons, 1)}
                      </td>
                      <td className="font-mono-wt px-1.5 py-1 text-right">
                        {entry.trips ?? '—'}
                      </td>
                      <td className="px-1.5 py-1 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleEditEntry(entry)}
                          className="mr-1 cursor-pointer rounded border border-[#CDD2DF] px-1.5 py-0.5 text-[10.5px] text-[#16244A]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(entry)}
                          className="cursor-pointer rounded border border-[#F8E9EC] bg-[#F8E9EC] px-1.5 py-0.5 text-[10.5px] text-[#A83246]"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* 2. REPORT */}
        <div className="rounded-lg border border-[#E1E4EC] bg-white p-3.5 space-y-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#68708A]">
            2. REPORT
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Month</label>
            <select
              disabled={months.length === 0}
              value={activeMonth ? `${activeMonth.year}-${String(activeMonth.month).padStart(2, '0')}` : ''}
              onChange={(e) => setSelectedMonthKey(e.target.value)}
              className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12px] disabled:opacity-50"
            >
              {months.length === 0 ? (
                <option value="">No data yet</option>
              ) : (
                months.map((m) => {
                  const key = `${m.year}-${String(m.month).padStart(2, '0')}`;
                  return (
                    <option key={key} value={key}>
                      {m.label}
                    </option>
                  );
                })
              )}
            </select>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[#1B2233]">
            <input
              type="checkbox"
              checked={showTrips}
              onChange={(e) => setShowTrips(e.target.checked)}
            />
            Show trips (in PDF)
          </label>
          <label
            className={`flex items-center gap-2 text-[12px] ${
              report?.splitAvailable ? 'cursor-pointer text-[#1B2233]' : 'text-[#9AA1B5]'
            }`}
          >
            <input
              type="checkbox"
              disabled={!report?.splitAvailable}
              checked={activeShowSplit}
              onChange={(e) => setShowSplit(e.target.checked)}
            />
            Show Market / Retail separately
          </label>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Paper</label>
            <select
              value={pageSize}
              onChange={(e) =>
                setPageSize(e.target.value as 'A4 Landscape' | 'A3 Landscape')
              }
              className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12px]"
            >
              <option value="A4 Landscape">A4 Landscape</option>
              <option value="A3 Landscape">A3 Landscape</option>
            </select>
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#68708A]">
              <span>Preview zoom</span>
              <span>{zoomPercent}%</span>
            </div>
            <input
              type="range"
              min={30}
              max={150}
              value={zoomPercent}
              onChange={(e) => setZoomPercent(Number(e.target.value))}
              className="w-full"
            />
          </div>
        </div>
      </div>

      {/* Right preview area */}
      <div className="flex min-w-0 flex-col gap-2.5">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E1E4EC] bg-white px-3 py-2 no-print">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xlsm,.xls"
            onChange={handleImportExcel}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Import Excel file (Qty + Date required, Truck # optional)"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#16244A] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#223564]"
          >
            <FolderOpen className="h-4 w-4" />
            Import Excel
          </button>
          <button
            type="button"
            disabled={!report}
            onClick={handlePrint}
            title="Print"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#CDD2DF] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#16244A] hover:border-[#16244A] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Printer className="h-4 w-4" />
            Print
          </button>
          <button
            type="button"
            disabled={!report}
            onClick={handlePrint}
            title="Save as PDF (use Print → Save as PDF)"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#CDD2DF] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#16244A] hover:border-[#16244A] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FileDown className="h-4 w-4" />
            Save PDF
          </button>
          <span className="text-[11.5px] text-[#68708A]">
            {imported ? imported.fileName : 'Manual entries'}
          </span>
        </div>

        {/* Printable preview frame */}
        <div className="min-h-[540px] overflow-auto rounded-lg border border-[#E1E4EC] bg-[#F1F2F6] p-3 print-area">
          {!report ? (
            <div className="flex h-[480px] items-center justify-center text-[14px] text-[#9AA1B5]">
              Add tonnage or import an Excel file — the report preview appears here.
            </div>
          ) : (
            <div
              className="mx-auto bg-white p-6 shadow-sm print:w-full print:max-w-none print:p-0 print:shadow-none"
              style={{
                width: `${paperWidthPx}px`,
                transform: `scale(${zoomPercent / 100})`,
                transformOrigin: 'top left',
              }}
            >
              {/* Report Header */}
              <div className="flex items-center justify-between border-b-2 border-[#16244A] pb-3">
                <div className="flex items-center gap-3">
                  <img
                    src="/assets/company-logo.png"
                    alt="BGL"
                    className="h-11 w-auto object-contain"
                  />
                  <div>
                    <div className="text-[16px] font-bold text-[#16244A]">
                      Bridgeline Global Logistics Pvt Ltd
                    </div>
                    <div className="text-[11.5px] text-[#68708A]">
                      Daily Freight Impact Report — {report.monthLabel}
                    </div>
                  </div>
                </div>
                <div className="text-right text-[11px] text-[#68708A]">
                  <div className="font-semibold text-[#16244A]">{pageSize}</div>
                  <div>50% HSD Pass-Through</div>
                </div>
              </div>

              {/* KPI Strip */}
              <div
                className={`mt-3 grid gap-2 ${
                  showTrips ? 'grid-cols-5' : 'grid-cols-4'
                }`}
              >
                <div className="rounded border border-[#CDD2DF] bg-[#F7F8FB] px-3 py-2">
                  <div className="text-[9.5px] font-semibold uppercase text-[#68708A]">
                    Total Quantity
                  </div>
                  <div className="font-mono-wt text-[14px] font-bold text-[#16244A]">
                    {fmtNum(report.tons, 2)} MT
                  </div>
                </div>
                {showTrips && (
                  <div className="rounded border border-[#CDD2DF] bg-[#F7F8FB] px-3 py-2">
                    <div className="text-[9.5px] font-semibold uppercase text-[#68708A]">
                      Total Trips
                    </div>
                    <div className="font-mono-wt text-[14px] font-bold text-[#16244A]">
                      {fmtN0(report.trips)}
                    </div>
                  </div>
                )}
                <div className="rounded border border-[#CDD2DF] bg-[#F7F8FB] px-3 py-2">
                  <div className="text-[9.5px] font-semibold uppercase text-[#68708A]">
                    Actual Amount
                  </div>
                  <div className="font-mono-wt text-[14px] font-bold text-[#16244A]">
                    {fmtRs0(report.actualAmount)}
                  </div>
                </div>
                <div className="rounded border border-[#CDD2DF] bg-[#F7F8FB] px-3 py-2">
                  <div className="text-[9.5px] font-semibold uppercase text-[#68708A]">
                    Expected Amount
                  </div>
                  <div className="font-mono-wt text-[14px] font-bold text-[#16244A]">
                    {fmtRs0(report.expectedAmount)}
                  </div>
                </div>
                <div
                  className={`rounded border px-3 py-2 ${
                    report.difference < 0
                      ? 'border-[#E6B8C0] bg-[#F8E9EC]'
                      : 'border-[#B6DACD] bg-[#E6F4EF]'
                  }`}
                >
                  <div className="text-[9.5px] font-semibold uppercase text-[#68708A]">
                    Net Impact (Act − Exp)
                  </div>
                  <div
                    className={`font-mono-wt text-[14px] font-bold ${
                      report.difference < 0 ? 'text-[#A83246]' : 'text-[#146C52]'
                    }`}
                  >
                    {fmtRs0(report.difference)}
                  </div>
                </div>
              </div>

              {/* Freight Rate Period Summary */}
              {periodSummaries.length > 0 && (
                <div className="mt-4">
                  <div className="mb-1 text-[11px] font-bold uppercase text-[#16244A]">
                    Freight Rate Period Summary (Active Days Only)
                  </div>
                  <table className="w-full border-collapse border border-[#CDD2DF] text-[10.5px]">
                    <thead className="bg-[#16244A] text-white">
                      <tr>
                        <th className="px-2 py-1 text-left">Period</th>
                        <th className="px-2 py-1 text-right">Days</th>
                        <th className="px-2 py-1 text-right">Tons (MT)</th>
                        <th className="px-2 py-1 text-right">Actual/T</th>
                        <th className="px-2 py-1 text-right">Expected/T</th>
                        <th className="px-2 py-1 text-right">Actual Amount</th>
                        <th className="px-2 py-1 text-right">Expected Amount</th>
                        <th className="px-2 py-1 text-right">Difference (Rs)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E1E4EC]">
                      {periodSummaries.map((p) => (
                        <tr key={`${p.from}-${p.to}`}>
                          <td className="px-2 py-1">
                            {fmtDdMmm(p.from)} → {fmtDdMmm(p.to)}
                          </td>
                          <td className="font-mono-wt px-2 py-1 text-right">{p.days}</td>
                          <td className="font-mono-wt px-2 py-1 text-right">
                            {fmtNum(p.tons, 2)}
                          </td>
                          <td className="font-mono-wt px-2 py-1 text-right">
                            {fmtPkrPerTon(p.actualRate)}
                          </td>
                          <td className="font-mono-wt px-2 py-1 text-right">
                            {fmtPkrPerTon(p.expectedRate)}
                          </td>
                          <td className="font-mono-wt px-2 py-1 text-right">
                            {fmtRs0(p.actualAmount)}
                          </td>
                          <td className="font-mono-wt px-2 py-1 text-right">
                            {fmtRs0(p.expectedAmount)}
                          </td>
                          <td
                            className={`font-mono-wt px-2 py-1 text-right font-bold ${
                              p.difference < 0 ? 'text-[#A83246]' : 'text-[#146C52]'
                            }`}
                          >
                            {fmtRs0(p.difference)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Market / Retail Period Summary */}
              {activeShowSplit && periodSummaries.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1 text-[11px] font-bold uppercase text-[#16244A]">
                    Market / Retail Split Period Summary
                  </div>
                  <table className="w-full border-collapse border border-[#CDD2DF] text-[10.5px]">
                    <thead className="bg-[#223564] text-white">
                      <tr>
                        <th className="px-2 py-1 text-left">Period</th>
                        <th className="px-2 py-1 text-right">Market Actual</th>
                        <th className="px-2 py-1 text-right">Market Expected</th>
                        <th className="px-2 py-1 text-right">Market Diff</th>
                        <th className="px-2 py-1 text-right">Retail Actual</th>
                        <th className="px-2 py-1 text-right">Retail Expected</th>
                        <th className="px-2 py-1 text-right">Retail Diff</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E1E4EC]">
                      {periodSummaries.map((p) => {
                        const mDiff = p.marketActual - p.marketExpected;
                        const rDiff = p.retailActual - p.retailExpected;
                        return (
                          <tr key={`split-${p.from}-${p.to}`}>
                            <td className="px-2 py-1">
                              {fmtDdMmm(p.from)} → {fmtDdMmm(p.to)}
                            </td>
                            <td className="font-mono-wt px-2 py-1 text-right">
                              {fmtRs0(p.marketActual)}
                            </td>
                            <td className="font-mono-wt px-2 py-1 text-right">
                              {fmtRs0(p.marketExpected)}
                            </td>
                            <td
                              className={`font-mono-wt px-2 py-1 text-right font-bold ${
                                mDiff < 0 ? 'text-[#A83246]' : 'text-[#146C52]'
                              }`}
                            >
                              {fmtRs0(mDiff)}
                            </td>
                            <td className="font-mono-wt px-2 py-1 text-right">
                              {fmtRs0(p.retailActual)}
                            </td>
                            <td className="font-mono-wt px-2 py-1 text-right">
                              {fmtRs0(p.retailExpected)}
                            </td>
                            <td
                              className={`font-mono-wt px-2 py-1 text-right font-bold ${
                                rDiff < 0 ? 'text-[#A83246]' : 'text-[#146C52]'
                              }`}
                            >
                              {fmtRs0(rDiff)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Daywise Table */}
              <div className="mt-4">
                <div className="mb-1 text-[11px] font-bold uppercase text-[#16244A]">
                  Daywise Freight Impact Detail
                </div>
                <table className="w-full border-collapse border border-[#CDD2DF] text-[10px]">
                  <thead className="bg-[#16244A] text-white">
                    <tr>
                      <th className="px-1.5 py-1.5 text-left">Date</th>
                      {showTrips && <th className="px-1.5 py-1.5 text-right">Trips</th>}
                      <th className="px-1.5 py-1.5 text-right">Tons</th>
                      <th className="px-1.5 py-1.5 text-right">HSD</th>
                      {activeShowSplit && (
                        <>
                          <th className="px-1.5 py-1.5 text-right">Mkt Act</th>
                          <th className="px-1.5 py-1.5 text-right">Mkt Exp</th>
                          <th className="px-1.5 py-1.5 text-right">Rtl Act</th>
                          <th className="px-1.5 py-1.5 text-right">Rtl Exp</th>
                        </>
                      )}
                      <th className="px-1.5 py-1.5 text-right">Actual/T</th>
                      <th className="px-1.5 py-1.5 text-right">Expected/T</th>
                      <th className="px-1.5 py-1.5 text-right">Actual Amt</th>
                      <th className="px-1.5 py-1.5 text-right">Expected Amt</th>
                      <th className="px-1.5 py-1.5 text-right">Diff (Rs)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E1E4EC]">
                    {report.days.map((d) => {
                      const isZero = d.tons <= 0;
                      const displayActualRate = isZero ? d.applicableRate : d.actualRate;
                      const rateDiff =
                        displayActualRate != null && d.expectedRate != null
                          ? displayActualRate - d.expectedRate
                          : null;
                      return (
                        <tr
                          key={d.date}
                          className={isZero ? 'bg-[#FAFBFD] text-[#68708A]' : 'bg-white'}
                        >
                          <td className="px-1.5 py-1 whitespace-nowrap font-medium">
                            {fmtDdMmmYy(d.date)}
                          </td>
                          {showTrips && (
                            <td className="font-mono-wt px-1.5 py-1 text-right">{d.trips}</td>
                          )}
                          <td className="font-mono-wt px-1.5 py-1 text-right">
                            {isZero ? '0.00' : fmtNum(d.tons, 2)}
                          </td>
                          <td className="font-mono-wt px-1.5 py-1 text-right">
                            {d.hsd != null ? fmtNum(d.hsd, 2) : '—'}
                          </td>
                          {activeShowSplit && (
                            <>
                              <td className="font-mono-wt px-1.5 py-1 text-right">
                                {d.marketActual != null ? fmtN0(d.marketActual) : '—'}
                              </td>
                              <td className="font-mono-wt px-1.5 py-1 text-right">
                                {d.marketExpected != null ? fmtN0(d.marketExpected) : '—'}
                              </td>
                              <td className="font-mono-wt px-1.5 py-1 text-right">
                                {d.retailActual != null ? fmtN0(d.retailActual) : '—'}
                              </td>
                              <td className="font-mono-wt px-1.5 py-1 text-right">
                                {d.retailExpected != null ? fmtN0(d.retailExpected) : '—'}
                              </td>
                            </>
                          )}
                          <td className="font-mono-wt px-1.5 py-1 text-right">
                            {displayActualRate != null ? fmtNum(displayActualRate, 2) : '—'}
                          </td>
                          <td className="font-mono-wt px-1.5 py-1 text-right">
                            {d.expectedRate != null ? (
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 font-semibold ${
                                  rateDiff != null && rateDiff < 0
                                    ? 'bg-[#F8E9EC] text-[#A83246]'
                                    : 'bg-[#E6F4EF] text-[#146C52]'
                                }`}
                              >
                                {fmtNum(d.expectedRate, 2)}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="font-mono-wt px-1.5 py-1 text-right">
                            {isZero ? '0' : fmtN0(d.actualAmount)}
                          </td>
                          <td className="font-mono-wt px-1.5 py-1 text-right">
                            {d.expectedAmount != null ? fmtN0(d.expectedAmount) : '—'}
                          </td>
                          <td
                            className={`font-mono-wt px-1.5 py-1 text-right font-semibold ${
                              d.difference == null || isZero
                                ? 'text-[#68708A]'
                                : d.difference < 0
                                  ? 'text-[#A83246]'
                                  : 'text-[#146C52]'
                            }`}
                          >
                            {d.difference != null ? fmtN0(d.difference) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t-2 border-[#16244A] bg-[#F1F2F6] font-bold">
                    <tr>
                      <td className="px-1.5 py-1.5">MONTHLY TOTAL</td>
                      {showTrips && (
                        <td className="font-mono-wt px-1.5 py-1.5 text-right">
                          {fmtN0(report.trips)}
                        </td>
                      )}
                      <td className="font-mono-wt px-1.5 py-1.5 text-right">
                        {fmtNum(report.tons, 2)}
                      </td>
                      <td />
                      {activeShowSplit && (
                        <>
                          <td className="font-mono-wt px-1.5 py-1.5 text-right">
                            {fmtN0(report.marketActual)}
                          </td>
                          <td className="font-mono-wt px-1.5 py-1.5 text-right">
                            {fmtN0(report.marketExpected)}
                          </td>
                          <td className="font-mono-wt px-1.5 py-1.5 text-right">
                            {fmtN0(report.retailActual)}
                          </td>
                          <td className="font-mono-wt px-1.5 py-1.5 text-right">
                            {fmtN0(report.retailExpected)}
                          </td>
                        </>
                      )}
                      <td className="font-mono-wt px-1.5 py-1.5 text-right">
                        {fmtNum(report.actualRate, 2)}
                      </td>
                      <td />
                      <td className="font-mono-wt px-1.5 py-1.5 text-right">
                        {fmtN0(report.actualAmount)}
                      </td>
                      <td className="font-mono-wt px-1.5 py-1.5 text-right">
                        {fmtN0(report.expectedAmount)}
                      </td>
                      <td
                        className={`font-mono-wt px-1.5 py-1.5 text-right ${
                          report.difference < 0 ? 'text-[#A83246]' : 'text-[#146C52]'
                        }`}
                      >
                        {fmtN0(report.difference)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Baselines footer */}
              <div className="mt-3 space-y-1 border-t border-[#E1E4EC] pt-2 text-[9.5px] text-[#68708A]">
                {report.baselines.map((b, i) => (
                  <div key={i}>
                    Baseline ({fmtDdMmm(b.from)}–{fmtDdMmm(b.to)}): Market Rs{' '}
                    {fmtNum(b.marketBase, 0)} @ HSD {fmtNum(b.marketDieselBase, 2)} | Retail Rs{' '}
                    {fmtNum(b.retailBase, 0)} @ HSD {fmtNum(b.retailDieselBase, 2)}
                    {b.revision ? ` (Revision ${fmtDdMmmYy(b.revision)})` : ' (Approved Defaults)'}
                  </div>
                ))}
                {report.missingHsdDates.length > 0 && (
                  <div className="font-semibold text-[#A83246]">
                    Missing HSD rate on {report.missingHsdDates.length} day(s):{' '}
                    {report.missingHsdDates.slice(0, 6).join(', ')}
                    {report.missingHsdDates.length > 6 ? ' ...' : ''}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <p className="text-[11.5px] text-[#68708A] no-print">{statusMessage}</p>
      </div>

      <ConfirmModal
        open={deleteTarget != null}
        title="Delete Tonnage Entry"
        message={
          deleteTarget
            ? `Delete manual entry for ${deleteTarget.date} (${fmtNum(deleteTarget.tons, 2)} MT)?`
            : ''
        }
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
