import React, { useEffect, useMemo, useState } from 'react';
import { CalculatorDraft, DatabaseState } from '../types/models';
import { effectiveRateOn, saveCalculatorEntry } from '../services/database';
import { addDaysIso, fmtDdMmmYy, fmtMoney, fmtPc, parseFiniteNumber, roundHalfUp } from '../utils/fmt';

interface CalculatorPageProps {
  db: DatabaseState;
  onUpdateDb: (next: DatabaseState) => void;
  draft: CalculatorDraft | null;
  onClearDraft: () => void;
}

type SourceRowKind = 'Title' | 'Effective' | 'MainTitle' | 'Header' | 'Normal' | 'Accent' | 'Black';
type DetailKind = 'Normal' | 'Green' | 'Orange' | 'Red' | 'Separator';

interface SourceSheetRow {
  kind: SourceRowKind;
  desc: string;
  descLink?: string;
  value?: string;
}

interface DetailRow {
  kind: DetailKind;
  label?: string;
  value?: string;
}

export const CalculatorPage: React.FC<CalculatorPageProps> = ({
  db,
  onUpdateDb,
  draft,
  onClearDraft,
}) => {
  const [oldDate, setOldDate] = useState('');
  const [oldHsd, setOldHsd] = useState('');
  const [newDate, setNewDate] = useState('');
  const [currentHsd, setCurrentHsd] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [oldFreight, setOldFreight] = useState('');
  const [impactPct, setImpactPct] = useState('50');
  const [actualFreight, setActualFreight] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!draft) return;
    setEffectiveDate(draft.effectiveDate ?? '');
    setOldDate(draft.oldDate ?? '');
    setNewDate(draft.newDate ?? '');
    setOldHsd(draft.oldHsd != null ? draft.oldHsd.toFixed(2) : '');
    setCurrentHsd(draft.newHsd != null ? draft.newHsd.toFixed(2) : '');
    setOldFreight(draft.oldFreight != null ? String(Math.round(draft.oldFreight)) : '');
    setActualFreight(draft.actualFreight != null ? String(Math.round(draft.actualFreight)) : '');
    setImpactPct(draft.impactPct != null ? String(draft.impactPct) : '50');
    setSaveStatus('Loaded for reference — change values & Save to add a fresh entry');
    onClearDraft();
  }, [draft, onClearDraft]);

  const handleOldDateChange = (val: string) => {
    setOldDate(val);
    if (val) {
      const rate = effectiveRateOn(db, addDaysIso(val, -1));
      if (rate != null) setOldHsd(rate.toFixed(2));
    }
  };

  const handleNewDateChange = (val: string) => {
    setNewDate(val);
    if (val) {
      const rate = effectiveRateOn(db, val);
      if (rate != null) setCurrentHsd(rate.toFixed(2));
    }
  };

  const result = useMemo(() => {
    const o = parseFiniteNumber(oldHsd);
    const n = parseFiniteNumber(currentHsd);
    const f = parseFiniteNumber(oldFreight);
    const impact = parseFiniteNumber(impactPct) ?? 50;
    const a = parseFiniteNumber(actualFreight);
    const hasActual = a != null;

    if (o == null || n == null || f == null || o === 0 || n === 0 || f === 0) {
      return {
        hasResult: false,
        kpiDiff: '—',
        kpiPct: '—',
        kpiImpact: '—',
        kpiExpected: '—',
        sourceRows: [
          { kind: 'Normal' as SourceRowKind, desc: 'Fill Old HSD, Current HSD and Old Freight above to calculate.' },
        ],
        detailRows: [{ kind: 'Normal' as DetailKind, label: 'No calculation yet.' }],
      };
    }

    const i = impact / 100.0;
    const d = n - o;
    const p = (d / o) * 100.0;
    const imp = p * i;
    const er = (f * imp) / 100.0;
    const en = f + er;
    const diff = hasActual ? a! - en : 0;

    const freightIncRounded = roundHalfUp(er);
    const newRetail = roundHalfUp(f + freightIncRounded);

    const sourceRows: SourceSheetRow[] = [
      { kind: 'Title', desc: 'BGL Freight impact' },
      {
        kind: 'Effective',
        desc: 'New FREIGHT EFFECTIVE FROM',
        value: effectiveDate ? fmtDdMmmYy(effectiveDate) : '—',
      },
      { kind: 'MainTitle', desc: 'Diesel Price impact on Freight' },
      { kind: 'Header', desc: 'Description', value: 'Value' },
      {
        kind: 'Normal',
        desc: 'Old Diesel Price',
        descLink: `${oldDate ? fmtDdMmmYy(oldDate) : '—'}  PKR/LTR`,
        value: o.toFixed(2),
      },
      { kind: 'Normal', desc: 'Diesel Increase (PKR/Ltr)', value: d.toFixed(2) },
      {
        kind: 'Normal',
        desc: 'New Diesel Price',
        descLink: `${newDate ? fmtDdMmmYy(newDate) : '—'}  PKR /LTR`,
        value: n.toFixed(2),
      },
      { kind: 'Accent', desc: '% Increase in Diesel Price', value: `${p.toFixed(2)}%` },
      {
        kind: 'Accent',
        desc: `Impact Transferred (${Math.round(impact)}%)`,
        value: `${roundHalfUp(imp)}%`,
      },
      { kind: 'Normal', desc: 'Old Rates (before change in fuel price)', value: String(roundHalfUp(f)) },
      {
        kind: 'Accent',
        desc: `Freight Increase (${roundHalfUp(imp)}%)`,
        value: String(freightIncRounded),
      },
      { kind: 'Black', desc: 'New Retail Freight', value: String(newRetail) },
      {
        kind: 'Black',
        desc: 'MLCF Announcement rate',
        value: hasActual ? String(roundHalfUp(a!)) : '—',
      },
    ];

    const detailRows: DetailRow[] = [
      { kind: 'Normal', label: 'Old HSD:', value: fmtMoney(o) },
      { kind: 'Normal', label: 'Current HSD:', value: fmtMoney(n) },
      { kind: 'Green', label: 'HSD Difference:', value: fmtMoney(d) },
      { kind: 'Separator' },
      { kind: 'Orange', label: 'HSD Change:', value: fmtPc(p) },
      { kind: 'Orange', label: '50% Impact:', value: fmtPc(imp) },
      { kind: 'Separator' },
      { kind: 'Green', label: 'Expected Freight INC/DEC:', value: fmtMoney(er) },
      { kind: 'Green', label: 'Expected New Freight:', value: fmtMoney(en) },
      { kind: 'Separator' },
      { kind: 'Normal', label: 'Actual Freight:', value: hasActual ? fmtMoney(a!) : '—' },
      { kind: 'Separator' },
      {
        kind: !hasActual || diff === 0 ? 'Normal' : diff < 0 ? 'Red' : 'Green',
        label: 'Actual vs Expected Difference:',
        value: hasActual ? fmtMoney(diff) : '—',
      },
    ];

    return {
      hasResult: true,
      kpiDiff: `${d >= 0 ? '+' : ''}${d.toFixed(2)}`,
      kpiPct: fmtPc(p),
      kpiImpact: fmtPc(imp),
      kpiExpected: fmtMoney(en),
      sourceRows,
      detailRows,
    };
  }, [oldHsd, currentHsd, oldFreight, impactPct, actualFreight, effectiveDate, oldDate, newDate]);

  const handleSave = () => {
    setErrorMsg('');
    const o = parseFiniteNumber(oldHsd);
    const n = parseFiniteNumber(currentHsd);
    const f = parseFiniteNumber(oldFreight);
    const a = parseFiniteNumber(actualFreight);
    const imp = parseFiniteNumber(impactPct);

    if (!effectiveDate || !oldDate || !newDate || o == null || n == null || f == null || a == null || imp == null) {
      setErrorMsg('Please fill Old HSD date, Current HSD date, Freight effective date, Old freight and Actual freight before saving.');
      return;
    }

    const saved = saveCalculatorEntry(db, {
      effectiveDate,
      oldDate,
      newDate,
      oldHsd: o,
      newHsd: n,
      oldFreight: f,
      actualFreight: a,
      impactPct: imp,
    });
    onUpdateDb(saved.db);
    setSaveStatus(saved.message);
    setTimeout(() => {
      setSaveStatus((prev) => (prev === saved.message ? '' : prev));
    }, 3500);
  };

  return (
    <div className="mx-auto max-w-[1300px] space-y-4 px-6 py-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif-wt text-[21px] font-semibold text-[#1B2233]">
            HSD → freight calculator
          </h2>
          <p className="mt-1 text-[12.5px] text-[#68708A]">
            Exact 50% formula, run on any pair of values — click Save to record this entry in Freight &amp; HSD History
          </p>
          {saveStatus && (
            <p className="mt-1 text-[12px] font-semibold text-[#146C52]">{saveStatus}</p>
          )}
          {errorMsg && (
            <p className="mt-1 text-[12px] font-semibold text-[#A83246]">{errorMsg}</p>
          )}
        </div>
        <button
          type="button"
          onClick={handleSave}
          className="cursor-pointer rounded-md bg-[#16244A] px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-[#223564]"
        >
          Save to History
        </button>
      </div>

      {/* Inputs Card */}
      <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E1E4EC] bg-white px-[18px] py-4 md:grid-cols-4">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Old HSD date</label>
          <input
            type="date"
            value={oldDate}
            onChange={(e) => handleOldDateChange(e.target.value)}
            className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Old HSD (auto)</label>
          <input
            type="text"
            value={oldHsd}
            onChange={(e) => setOldHsd(e.target.value)}
            placeholder="e.g. 398.04"
            className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Current HSD date</label>
          <input
            type="date"
            value={newDate}
            onChange={(e) => handleNewDateChange(e.target.value)}
            className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Current HSD</label>
          <input
            type="text"
            value={currentHsd}
            onChange={(e) => setCurrentHsd(e.target.value)}
            placeholder="e.g. 403.32"
            className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Freight effective from</label>
          <input
            type="date"
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
            className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Old freight</label>
          <input
            type="text"
            value={oldFreight}
            onChange={(e) => setOldFreight(e.target.value)}
            placeholder="e.g. 3048"
            className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Impact %</label>
          <input
            type="text"
            value={impactPct}
            onChange={(e) => setImpactPct(e.target.value)}
            className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Actual freight</label>
          <input
            type="text"
            value={actualFreight}
            onChange={(e) => setActualFreight(e.target.value)}
            placeholder="e.g. 3128"
            className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
          />
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-[#E1E4EC] bg-white md:grid-cols-4">
        <div className="border-b border-r border-[#E1E4EC] px-[18px] py-3.5 md:border-b-0">
          <div className="text-[11px] font-medium text-[#68708A]">HSD DIFFERENCE</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#16244A]">
            {result.kpiDiff}
          </div>
        </div>
        <div className="border-b border-[#E1E4EC] px-[18px] py-3.5 md:border-b-0 md:border-r">
          <div className="text-[11px] font-medium text-[#68708A]">HSD CHANGE %</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#16244A]">
            {result.kpiPct}
          </div>
        </div>
        <div className="border-r border-[#E1E4EC] px-[18px] py-3.5">
          <div className="text-[11px] font-medium text-[#68708A]">50% IMPACT</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#16244A]">
            {result.kpiImpact}
          </div>
        </div>
        <div className="px-[18px] py-3.5">
          <div className="text-[11px] font-medium text-[#68708A]">EXPECTED FREIGHT</div>
          <div className="font-serif-wt mt-1.5 text-[23px] font-semibold text-[#146C52]">
            {result.kpiExpected}
          </div>
        </div>
      </div>

      {/* Result panels */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        {/* Source sheet */}
        <div>
          <div className="mb-2 text-[11.5px] font-semibold text-[#68708A]">RESULT</div>
          <div className="overflow-hidden border-2 border-[#1D1D1D] bg-white">
            {result.sourceRows.map((row, idx) => {
              if (row.kind === 'Title') {
                return (
                  <div key={idx} className="border-b border-[#777777] bg-[#C7E1B6] px-2.5 py-1.5 text-center text-[18px] font-bold text-[#111]">
                    {row.desc}
                  </div>
                );
              }
              if (row.kind === 'MainTitle') {
                return (
                  <div key={idx} className="border-b border-[#777777] bg-white px-2.5 py-1.5 text-center text-[20px] font-bold text-[#111]">
                    {row.desc}
                  </div>
                );
              }
              if (row.kind === 'Effective') {
                return (
                  <div key={idx} className="grid grid-cols-[1.65fr_0.65fr] border-b border-[#777777] bg-[#FFF900] px-2.5 py-1.5 font-bold">
                    <span className="text-[14px] text-[#111]">{row.desc}</span>
                    <span className="text-center text-[15px] text-[#E33424]">{row.value}</span>
                  </div>
                );
              }
              if (row.kind === 'Header') {
                return (
                  <div key={idx} className="grid grid-cols-[1.65fr_0.65fr] border-b border-[#777777] bg-white px-2.5 py-1.5 text-[14px] font-bold text-[#111]">
                    <span>{row.desc}</span>
                    <span className="text-center">{row.value}</span>
                  </div>
                );
              }
              if (row.kind === 'Black') {
                return (
                  <div key={idx} className="grid grid-cols-[1.65fr_0.65fr] border-b border-[#777777] bg-[#050505] px-2.5 py-1.5 text-[15px] font-bold text-white last:border-b-0">
                    <span>{row.desc}</span>
                    <span className="text-center">{row.value}</span>
                  </div>
                );
              }
              return (
                <div key={idx} className="grid grid-cols-[1.65fr_0.65fr] items-center border-b border-[#777777] bg-white px-2.5 py-1.5 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] text-[#111]">{row.desc}</span>
                    {row.descLink && (
                      <span className="text-[12.5px] font-semibold text-[#4A73A7]">{row.descLink}</span>
                    )}
                  </div>
                  <span
                    className={`text-center text-[15px] ${
                      row.kind === 'Accent' ? 'font-bold text-[#E77D25]' : 'text-[#111]'
                    }`}
                  >
                    {row.value}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Exact detail card */}
        <div className="pt-0 lg:pt-[26px]">
          <div className="overflow-hidden rounded-[2px] border border-[#8D8D8D] bg-white">
            <div className="bg-[#16244A] px-2 py-1.5 text-center text-[16px] font-bold text-white">
              Result
            </div>
            <div className="px-4 py-2">
              {result.detailRows.map((d, idx) => {
                if (d.kind === 'Separator') {
                  return <div key={idx} className="my-1.5 border-t-2 border-[#AAAAAA]" />;
                }
                const valColor =
                  d.kind === 'Green'
                    ? 'text-[#146C52]'
                    : d.kind === 'Orange'
                      ? 'text-[#E77D25]'
                      : d.kind === 'Red'
                        ? 'text-[#E00000]'
                        : 'text-[#16244A]';
                return (
                  <div key={idx} className="flex items-center justify-between py-1">
                    <span className="text-[13.5px] font-semibold text-[#16244A]">{d.label}</span>
                    <span className={`font-mono-wt text-[13.5px] font-semibold ${valColor}`}>
                      {d.value}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
