import React, { useMemo } from 'react';
import { Printer } from 'lucide-react';
import { DatabaseState } from '../types/models';
import { readDailyImpactReport } from '../services/database';
import { APPROVED_DEFAULTS, calculateRecommendation } from '../services/freightCalculator';
import {
  fmtDdMmmYyyy,
  fmtN0,
  fmtNum,
  fmtPkrPerTon,
  fmtSignedPkrPerTon,
} from '../utils/fmt';

interface DailyImpactPageProps {
  db: DatabaseState;
}

export const DailyImpactPage: React.FC<DailyImpactPageProps> = ({ db }) => {
  const vm = useMemo(() => {
    const report = readDailyImpactReport(db, 21, true);
    const s = APPROVED_DEFAULTS;

    if (!report.latestDiesel || !report.reportDate) {
      return {
        hasData: false,
        reportDate: '—',
        dieselLine: 'No HSD data available — import the approved workbook or sync PSO rates.',
        statusMessage: 'Reports view requires HSD rates in the database.',
        marketFormula: '—',
        retailFormula: '—',
        confirmedMarket: fmtPkrPerTon(s.marketRate),
        calculatedMarket: '—',
        marketImpact: '—',
        confirmedRetail: fmtPkrPerTon(s.retailRate),
        calculatedRetail: '—',
        retailImpact: '—',
        confirmedCombined: fmtPkrPerTon(s.currentTotal),
        recommendedCombined: '—',
        netImpact: '—',
        netImpactShortfall: false,
        rows: [] as {
          date: string;
          diesel: string;
          current: string;
          recommended: string;
          netImpact: string;
          isShortfall: boolean;
          rateStatus: string;
        }[],
      };
    }

    const latest = calculateRecommendation(report.latestDiesel, s);
    const mPct = (latest.marketChangePct * 100).toFixed(2);
    const mImp = (latest.marketImpactPct * 100).toFixed(2);
    const rPct = (latest.cumulativeChangePct * 100).toFixed(2);
    const rImp = (latest.retailImpactPct * 100).toFixed(2);

    const netDiff = latest.recommendedExact - s.currentTotal; // Recommended - Current
    const rows = [...report.rows].reverse().map((r) => {
      const diff = r.calc.recommended - s.currentTotal;
      return {
        date: fmtDdMmmYyyy(r.date),
        diesel: fmtNum(r.dieselRate, 2),
        current: fmtN0(s.currentTotal),
        recommended: fmtN0(r.calc.recommended),
        netImpact: fmtSignedPkrPerTon(diff),
        isShortfall: diff > 0, // Recommended > Current = shortfall (RED)
        rateStatus: r.isCarryForward ? 'Carried fwd' : 'PSO Official',
      };
    });

    return {
      hasData: true,
      reportDate: fmtDdMmmYyyy(report.reportDate),
      dieselLine: `Latest Effective HSD Rate: Rs ${fmtNum(report.latestDiesel, 2)}/L  |  50% Pass-Through (Approved)`,
      statusMessage: `Showing ${rows.length}-day window ending ${fmtDdMmmYyyy(report.reportDate)}`,
      marketFormula: `(${fmtNum(report.latestDiesel, 2)} − ${fmtNum(s.marketDieselBase, 2)}) / ${fmtNum(s.marketDieselBase, 2)} = ${mPct}% × 50% = ${mImp}%`,
      retailFormula: `(${fmtNum(report.latestDiesel, 2)} − ${fmtNum(s.retailDieselBase, 2)}) / ${fmtNum(s.retailDieselBase, 2)} = ${rPct}% × 50% = ${rImp}%`,
      confirmedMarket: fmtPkrPerTon(s.marketRate),
      calculatedMarket: fmtPkrPerTon(latest.calculatedMarket),
      marketImpact: fmtSignedPkrPerTon(latest.calculatedMarket - s.marketRate),
      confirmedRetail: fmtPkrPerTon(s.retailRate),
      calculatedRetail: fmtPkrPerTon(latest.calculatedRetail),
      retailImpact: fmtSignedPkrPerTon(latest.calculatedRetail - s.retailRate),
      confirmedCombined: fmtPkrPerTon(s.currentTotal),
      recommendedCombined: fmtPkrPerTon(latest.recommended),
      netImpact: fmtSignedPkrPerTon(netDiff),
      netImpactShortfall: netDiff > 0,
      rows,
    };
  }, [db]);

  return (
    <div className="mx-auto max-w-[1000px] space-y-3 px-6 py-5 print-area">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E1E4EC] bg-white px-5 py-3.5">
        <div className="flex items-center gap-3.5">
          <img
            src="/assets/company-logo.png"
            alt="Bridgeline Global Logistics"
            className="h-[52px] w-auto object-contain"
          />
          <div>
            <div className="text-[15px] font-bold text-[#073A66]">
              Bridgeline Global Logistics Pvt Ltd
            </div>
            <div className="mt-0.5 text-[12px] text-[#68708A]">Faisalabad</div>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <div className="text-[12px] text-[#68708A]">Management Report</div>
            <div className="text-[14px] font-semibold text-[#073A66]">{vm.reportDate}</div>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#CDD2DF] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#073A66] hover:border-[#073A66] no-print"
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </button>
        </div>
      </div>

      <div>
        <h2 className="text-[20px] font-bold text-[#073A66]">
          FREIGHT RATE CALCULATION SUMMARY
        </h2>
        <p className="mt-1 text-[13px] text-[#68708A]">{vm.dieselLine}</p>
        <p className="text-[12px] text-[#68708A]">{vm.statusMessage}</p>
      </div>

      {/* Section 1 & 2: MARKET / RETAIL panels */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-[#E1E4EC] bg-white px-4 py-3.5">
          <div className="text-[13px] font-bold text-[#073A66]">MARKET BASE RATE</div>
          <div className="font-mono-wt my-2 rounded bg-[#F7F8FB] px-2.5 py-1.5 text-[12px] text-[#1B2233]">
            {vm.marketFormula}
          </div>
          <div className="space-y-1.5 text-[12.5px]">
            <div>
              <div className="text-[11px] text-[#68708A]">Active Confirmed Rate</div>
              <div className="font-semibold text-[#1B2233]">{vm.confirmedMarket}</div>
            </div>
            <div>
              <div className="text-[11px] text-[#68708A]">Calculated Rate</div>
              <div className="text-[15px] font-bold text-[#1F4E79]">{vm.calculatedMarket}</div>
            </div>
            <div>
              <div className="text-[11px] text-[#68708A]">Impact (Calculated − Confirmed)</div>
              <div className="font-semibold text-[#1B2233]">{vm.marketImpact}</div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#E1E4EC] bg-white px-4 py-3.5">
          <div className="text-[13px] font-bold text-[#073A66]">RETAIL RATE</div>
          <div className="font-mono-wt my-2 rounded bg-[#F7F8FB] px-2.5 py-1.5 text-[12px] text-[#1B2233]">
            {vm.retailFormula}
          </div>
          <div className="space-y-1.5 text-[12.5px]">
            <div>
              <div className="text-[11px] text-[#68708A]">Active Confirmed Rate</div>
              <div className="font-semibold text-[#1B2233]">{vm.confirmedRetail}</div>
            </div>
            <div>
              <div className="text-[11px] text-[#68708A]">Calculated Rate</div>
              <div className="text-[15px] font-bold text-[#1F4E79]">{vm.calculatedRetail}</div>
            </div>
            <div>
              <div className="text-[11px] text-[#68708A]">Impact (Calculated − Confirmed)</div>
              <div className="font-semibold text-[#1B2233]">{vm.retailImpact}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Section 3: Combined Freight Detail */}
      <div className="rounded-xl border border-[#E1E4EC] bg-white px-4 py-3.5">
        <div className="mb-2.5 text-[13px] font-bold text-[#073A66]">COMBINED FREIGHT DETAIL</div>
        <div className="space-y-1.5 text-[12.5px]">
          {[
            ['Confirmed Market Base Rate', vm.confirmedMarket, false],
            ['Confirmed Retail Rate', vm.confirmedRetail, false],
            ['Current Confirmed Combined Freight', vm.confirmedCombined, true],
            ['Calculated Market Base Rate', vm.calculatedMarket, false],
            ['Calculated Retail Rate', vm.calculatedRetail, false],
            ['New Recommended Combined Freight', vm.recommendedCombined, true],
          ].map(([label, val, bold]) => (
            <div key={String(label)} className="flex items-center justify-between">
              <span className={bold ? 'font-semibold text-[#1B2233]' : 'text-[#1B2233]'}>
                {label}
              </span>
              <span
                className={`font-mono-wt ${
                  bold ? 'font-bold text-[#1F4E79]' : 'font-semibold text-[#1B2233]'
                }`}
              >
                {val}
              </span>
            </div>
          ))}
          <div className="my-2 border-t border-[#E1E4EC]" />
          <div className="flex items-center justify-between text-[13px] font-bold">
            <span>Net Calculated Impact (Recommended − Current)</span>
            <span
              className={`font-mono-wt ${
                vm.netImpactShortfall ? 'text-[#A83246]' : 'text-[#146C52]'
              }`}
            >
              {vm.netImpact}
            </span>
          </div>
        </div>
      </div>

      {/* Section 4: 21-Day Window Table */}
      <div className="rounded-xl border border-[#E1E4EC] bg-white px-4 py-3.5">
        <div className="mb-2.5 text-[13px] font-bold text-[#073A66]">
          DATE-WISE COMBINED FREIGHT IMPACT (21-DAY WINDOW)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] border-collapse text-left text-[12px]">
            <thead className="border-b border-[#CDD2DF] bg-[#F7F8FB] text-[10.5px] font-semibold text-[#68708A]">
              <tr>
                <th className="px-2.5 py-2">Effective Date</th>
                <th className="px-2.5 py-2 text-right">Diesel (PKR/L)</th>
                <th className="px-2.5 py-2 text-right">Current (PKR/T)</th>
                <th className="px-2.5 py-2 text-right">Recommended (PKR/T)</th>
                <th className="px-2.5 py-2 text-right">Impact (PKR/T)</th>
                <th className="px-2.5 py-2">Rate Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E4EC]">
              {!vm.hasData ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[#9AA1B5]">
                    No HSD readings available yet.
                  </td>
                </tr>
              ) : (
                vm.rows.map((r) => (
                  <tr key={r.date} className="hover:bg-[#FAFBFD]">
                    <td className="px-2.5 py-1.5 font-medium">{r.date}</td>
                    <td className="font-mono-wt px-2.5 py-1.5 text-right">{r.diesel}</td>
                    <td className="font-mono-wt px-2.5 py-1.5 text-right">{r.current}</td>
                    <td className="font-mono-wt px-2.5 py-1.5 text-right font-semibold">
                      {r.recommended}
                    </td>
                    <td
                      className={`font-mono-wt px-2.5 py-1.5 text-right font-semibold ${
                        r.isShortfall ? 'text-[#A83246]' : 'text-[#146C52]'
                      }`}
                    >
                      {r.netImpact}
                    </td>
                    <td className="px-2.5 py-1.5 text-[11px] text-[#68708A]">{r.rateStatus}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="px-1 text-[11.5px] text-[#68708A]">
        Recommended rates are calculated values, not confirmed or implemented rates. Approved
        baselines: Market 403.32 base / Retail 500 @ 255.14 — 50% pass-through (locked).
      </p>
    </div>
  );
};
