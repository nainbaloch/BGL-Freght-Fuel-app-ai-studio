import React, { useMemo } from 'react';
import { DatabaseState } from '../types/models';
import {
  effectiveHsdOn,
  effectiveRateOn,
  readFreightAuditSnapshot,
} from '../services/database';
import {
  APPROVED_DEFAULTS,
  calculateRecommendation,
  CalculationSettings,
} from '../services/freightCalculator';
import { fmtDdMmmYy, fmtNum } from '../utils/fmt';

interface RevisionReviewPageProps {
  db: DatabaseState;
}

interface RevisionRow {
  dieselDate: string;
  dieselRate: string;
  freightDate: string;
  localFreight: string;
  retailFreight: string;
  actualTotal: string;
  formulaRetail: string;
  recommendedFreight: string;
  gap: string;
  gapIsShortfall: boolean;
  recommendation: string;
}

function rs2(value: number): string {
  return `Rs ${fmtNum(value, 2)}`;
}

function recommendationText(gap: number): string {
  if (Math.abs(gap) <= 0.5) {
    return 'Actual freight is aligned with the HSD-linked benchmark.';
  }
  return gap > 0
    ? `An upward freight adjustment of Rs ${fmtNum(gap, 2)}/ton is indicated.`
    : `Actual freight is Rs ${fmtNum(Math.abs(gap), 2)}/ton above the HSD-linked benchmark.`;
}

export const RevisionReviewPage: React.FC<RevisionReviewPageProps> = ({ db }) => {
  const vm = useMemo(() => {
    const snapshot = readFreightAuditSnapshot(db, 50);
    if (snapshot.freight.length === 0) {
      return {
        empty: true,
        statusMessage:
          'No freight data in the database — import the approved workbook from the Dashboard',
        cardLatestFreight: '—',
        cardLatestFreightDate: '',
        cardCurrentHsd: '—',
        cardCurrentHsdDate: '',
        cardFormulaRetail: '—',
        cardFormulaRetailDate: '',
        cardRecommendedFreight: '—',
        cardRecommendedFreightDate: '',
        calcLatestLocalFreight: '—',
        calcActualRetailFreight: '—',
        calcActualTotalFreight: '—',
        calcHsdAtRevision: '—',
        calcCurrentHsd: '—',
        calcCurrentFormulaRetail: '—',
        calcRecommendedFreight: '—',
        calcGapVsRecommended: '—',
        gapNegative: false,
        rows: [] as RevisionRow[],
      };
    }

    const s = APPROVED_DEFAULTS;
    const revisions = [...snapshot.freight].sort((a, b) => a.date.localeCompare(b.date));
    const latestFreight = revisions[revisions.length - 1];

    let lastMarket: number | null = null;
    let lastRetail: number | null = null;
    const ascRows: RevisionRow[] = [];

    for (const f of revisions) {
      const local: number = f.newMarket ?? lastMarket ?? s.marketRate;
      const retail: number = f.newRetail ?? lastRetail ?? s.retailRate;
      lastMarket = local;
      lastRetail = retail;

      const hsd = effectiveHsdOn(db, f.date);
      const diesel = hsd?.newHsd ?? null;
      const formulaRetail =
        diesel != null && diesel > 0
          ? s.retailBase * (1 + 0.5 * (diesel - s.retailDieselBase) / s.retailDieselBase)
          : s.retailBase;

      const recommended = local + formulaRetail;
      // Workbook G column: gap = recommended - actual. Positive = shortfall (RED).
      const gap = recommended - f.newFreight;

      ascRows.push({
        dieselDate: diesel != null && diesel > 0 && hsd ? fmtDdMmmYy(hsd.start) : '—',
        dieselRate: diesel != null && diesel > 0 ? fmtNum(diesel, 2) : '—',
        freightDate: fmtDdMmmYy(f.date),
        localFreight: fmtNum(local, 2),
        retailFreight: fmtNum(retail, 2),
        actualTotal: fmtNum(f.newFreight, 2),
        formulaRetail: fmtNum(formulaRetail, 2),
        recommendedFreight: fmtNum(recommended, 2),
        gap: `${gap >= 0 ? '' : '-'}${fmtNum(Math.abs(gap), 2)}`,
        gapIsShortfall: gap > 0,
        recommendation: recommendationText(gap),
      });
    }

    const rows = ascRows.reverse();
    const latestHsd = snapshot.hsd.length > 0 ? snapshot.hsd[snapshot.hsd.length - 1] : null;
    const currentRate = latestHsd?.newHsd ?? 0;

    const baseHsd = effectiveRateOn(db, latestFreight.date);
    const liveMarket = lastMarket ?? s.marketRate;
    const liveRetail = lastRetail ?? s.retailRate;

    const liveSettings: CalculationSettings =
      baseHsd != null && baseHsd > 0
        ? {
            marketDieselBase: baseHsd,
            marketRate: liveMarket,
            retailRate: liveRetail,
            retailBase: 500,
            retailDieselBase: 255.14,
            passThrough: s.passThrough,
            currentTotal: latestFreight.newFreight,
          }
        : s;

    const rec = calculateRecommendation(
      currentRate > 0 ? currentRate : liveSettings.marketDieselBase,
      liveSettings,
    );

    const gapVsRecommended = rec.impact; // Actual - Expected

    return {
      empty: false,
      statusMessage: `Freight Revision Review Report — ${rows.length} revisions, live calculated`,
      cardLatestFreight: rs2(latestFreight.newFreight),
      cardLatestFreightDate: fmtDdMmmYy(latestFreight.date),
      cardCurrentHsd: latestHsd ? `Rs ${fmtNum(currentRate, 2)}/L` : 'Rs —/L',
      cardCurrentHsdDate: latestHsd ? fmtDdMmmYy(latestHsd.end) : '',
      cardFormulaRetail: rs2(rec.calculatedRetail),
      cardFormulaRetailDate: latestHsd ? fmtDdMmmYy(latestHsd.end) : '',
      cardRecommendedFreight: rs2(rec.recommended),
      cardRecommendedFreightDate: latestHsd ? fmtDdMmmYy(latestHsd.end) : '',
      calcLatestLocalFreight: rs2(liveSettings.marketRate),
      calcActualRetailFreight: rs2(liveSettings.retailRate),
      calcActualTotalFreight: rs2(liveSettings.currentTotal),
      calcHsdAtRevision:
        baseHsd != null && baseHsd > 0
          ? `${fmtDdMmmYy(latestFreight.date)} - Rs ${fmtNum(baseHsd, 2)}/L`
          : fmtNum(liveSettings.marketDieselBase, 2),
      calcCurrentHsd: latestHsd ? fmtNum(currentRate, 2) : '—',
      calcCurrentFormulaRetail: rs2(rec.calculatedRetail),
      calcRecommendedFreight: rs2(rec.recommended),
      calcGapVsRecommended: `${gapVsRecommended >= 0 ? '' : '-'}Rs ${fmtNum(Math.abs(gapVsRecommended), 2)}`,
      gapNegative: gapVsRecommended < 0,
      rows,
    };
  }, [db]);

  return (
    <div className="space-y-2.5 p-3 md:p-4">
      {/* Navy title bar */}
      <div className="rounded bg-[#1F4E79] px-3.5 py-2.5 text-center">
        <h2 className="text-[19px] font-bold text-white">BGL Freight Revision Review Report</h2>
      </div>

      {/* 4 Light-blue KPI cards */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          { label: 'LATEST FREIGHT', value: vm.cardLatestFreight, date: vm.cardLatestFreightDate },
          { label: 'CURRENT HSD', value: vm.cardCurrentHsd, date: vm.cardCurrentHsdDate },
          { label: 'FORMULA RETAIL', value: vm.cardFormulaRetail, date: vm.cardFormulaRetailDate },
          {
            label: 'RECOMMENDED FREIGHT',
            value: vm.cardRecommendedFreight,
            date: vm.cardRecommendedFreightDate,
          },
        ].map((card) => (
          <div key={card.label} className="bg-[#D9E2F3] px-2.5 py-2 text-center">
            <div className="text-[10.5px] font-semibold text-[#1F4E79]">{card.label}</div>
            <div className="mt-1 text-[19px] font-bold text-[#1F4E79]">{card.value}</div>
            <div className="mt-0.5 min-h-[14px] text-[10.5px] text-[#68708A]">{card.date}</div>
          </div>
        ))}
      </div>

      {/* Yellow Calculation | Value | Recommendation panel + Table */}
      <div className="overflow-hidden rounded border border-[#1F4E79] bg-white">
        <div className="grid grid-cols-[260px_140px_1fr] bg-[#FFD966] px-2.5 py-1.5 text-[12px] font-bold text-[#3B2F00]">
          <div>Calculation</div>
          <div className="text-right pr-2">Value</div>
          <div className="pl-4">Recommendation</div>
        </div>
        <div className="grid grid-cols-[260px_140px_1fr] bg-[#FFF9E6] px-2.5 py-2 text-[11.5px] text-[#1B2233]">
          <div className="space-y-0.5">
            <div>Latest Local Freight</div>
            <div>Actual Retail Freight</div>
            <div>Actual Total Freight</div>
            <div>HSD at Latest Freight Revision</div>
            <div>Current HSD</div>
            <div>Current Formula Retail</div>
            <div>Recommended Freight</div>
            <div>Gap vs Recommended</div>
          </div>
          <div className="space-y-0.5 pr-2 text-right font-mono-wt">
            <div>{vm.calcLatestLocalFreight}</div>
            <div>{vm.calcActualRetailFreight}</div>
            <div>{vm.calcActualTotalFreight}</div>
            <div>{vm.calcHsdAtRevision}</div>
            <div>{vm.calcCurrentHsd}</div>
            <div>{vm.calcCurrentFormulaRetail}</div>
            <div>{vm.calcRecommendedFreight}</div>
            <div
              className={`font-semibold ${vm.gapNegative ? 'text-[#A83246]' : 'text-[#146C52]'}`}
            >
              {vm.calcGapVsRecommended}
            </div>
          </div>
          <div className="flex items-center pl-4 text-[12px] text-[#3B2F00]">
            {vm.empty
              ? 'Import the approved workbook from the Dashboard to review freight revisions.'
              : vm.rows[0]?.recommendation ?? ''}
          </div>
        </div>

        {/* Revisions table */}
        <div className="max-h-[600px] overflow-auto border-t border-[#1F4E79]">
          <table className="w-full min-w-[1160px] border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-[#1F4E79] text-[11px] font-semibold text-white">
              <tr>
                <th className="border-r border-[#16405F] px-2 py-2">Diesel Date</th>
                <th className="border-r border-[#16405F] px-2 py-2 text-right">Diesel Rate</th>
                <th className="border-r border-[#16405F] px-2 py-2">Freight Date</th>
                <th className="border-r border-[#16405F] px-2 py-2 text-right">Local Freight</th>
                <th className="border-r border-[#16405F] px-2 py-2 text-right">Retail Freight</th>
                <th className="border-r border-[#16405F] px-2 py-2 text-right">Actual Total</th>
                <th className="border-r border-[#16405F] px-2 py-2 text-right">Formula Retail</th>
                <th className="border-r border-[#16405F] px-2 py-2 text-right">
                  Recommended Freight
                </th>
                <th className="border-r border-[#16405F] px-2 py-2 text-right">Gap</th>
                <th className="px-2 py-2">Recommendation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E4EC] text-[11.5px]">
              {vm.rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-[#9AA1B5]">
                    No freight revisions recorded yet.
                  </td>
                </tr>
              ) : (
                vm.rows.map((r, idx) => (
                  <tr key={`${r.freightDate}-${idx}`} className="hover:bg-[#F7F8FB]">
                    <td className="px-2 py-1.5 whitespace-nowrap">{r.dieselDate}</td>
                    <td className="font-mono-wt px-2 py-1.5 text-right">{r.dieselRate}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{r.freightDate}</td>
                    <td className="font-mono-wt px-2 py-1.5 text-right">{r.localFreight}</td>
                    <td className="font-mono-wt px-2 py-1.5 text-right">{r.retailFreight}</td>
                    <td className="font-mono-wt px-2 py-1.5 text-right font-semibold">
                      {r.actualTotal}
                    </td>
                    <td className="font-mono-wt px-2 py-1.5 text-right">{r.formulaRetail}</td>
                    <td className="font-mono-wt px-2 py-1.5 text-right font-semibold">
                      {r.recommendedFreight}
                    </td>
                    <td
                      className={`font-mono-wt px-2 py-1.5 text-right font-semibold ${
                        r.gapIsShortfall ? 'text-[#A83246]' : 'text-[#146C52]'
                      }`}
                    >
                      {r.gap}
                    </td>
                    <td className="max-w-[380px] px-2 py-1.5 text-[#1B2233]">
                      {r.recommendation}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="px-1 text-[11px] italic text-[#68708A]">
        HSD Source: Pakistan State Oil (PSO) POL Archives | https://psopk.com/fuel-prices/pol/archives
      </p>
      <p className="px-1 text-[11.5px] text-[#68708A]">{vm.statusMessage}</p>
    </div>
  );
};
