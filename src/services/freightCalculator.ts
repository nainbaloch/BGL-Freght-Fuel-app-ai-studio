import { roundHalfUp } from '../utils/fmt';

export interface CalculationSettings {
  marketDieselBase: number;
  marketRate: number;
  retailRate: number;
  currentTotal: number;
  retailBase: number;
  passThrough: number;
  retailDieselBase: number;
}

export const APPROVED_DEFAULTS: CalculationSettings = {
  marketDieselBase: 403.32,
  marketRate: 3128,
  retailRate: 575,
  currentTotal: 3703,
  retailBase: 500,
  passThrough: 0.5,
  retailDieselBase: 255.14,
};

export interface RecommendationResult {
  dieselRate: number;
  marketChangePct: number; // fraction
  marketImpactPct: number; // fraction
  calculatedMarket: number; // integer ROUND_HALF_UP
  cumulativeChangePct: number; // fraction
  retailImpactPct: number; // fraction
  calculatedRetail: number; // integer ROUND_HALF_UP
  recommended: number; // calculatedMarket + calculatedRetail
  impact: number; // currentTotal - recommended
  calculatedMarketExact: number;
  calculatedRetailExact: number;
  recommendedExact: number;
  netImpactExact: number; // recommendedExact - currentTotal
}

export interface ExpectedFreightRequest {
  oldHsd?: number | null;
  currentHsd?: number | null;
  oldFreight: number;
  impactPercent?: number;
  actualFreight?: number | null;
}

export interface ExpectedFreightResult {
  basisStatus: 'CONFIRMED' | 'BASIS PENDING';
  hsdDifference?: number | null;
  hsdChangePercent?: number | null;
  expectedFreightChangePercent?: number | null;
  expectedIncDec?: number | null;
  expectedNewFreight?: number | null;
  actualFreight?: number | null;
  actualVsExpectedDifference?: number | null;
  auditStatus?: 'Aligned' | 'Direction Mismatch' | 'Over Adjusted' | 'Under Adjusted' | null;
}

/** BUSINESS_RULES §8 audit tolerance — locked ±0.50 percentage points. */
export const AUDIT_TOLERANCE_PP = 0.5;

export function calculateRecommendation(
  dieselRate: number,
  settings: CalculationSettings = APPROVED_DEFAULTS,
): RecommendationResult {
  const s = settings;
  const values = [
    dieselRate,
    s.marketDieselBase,
    s.marketRate,
    s.retailBase,
    s.retailDieselBase,
    s.passThrough,
    s.currentTotal,
  ];
  if (
    values.some((v) => !Number.isFinite(v)) ||
    Math.min(dieselRate, s.marketDieselBase, s.retailDieselBase) <= 0 ||
    s.passThrough < 0 ||
    s.passThrough > 1
  ) {
    throw new Error('Invalid diesel rate or calculation settings');
  }

  const mchg = (dieselRate - s.marketDieselBase) / s.marketDieselBase;
  const mimp = mchg * s.passThrough;
  const marketExact = s.marketRate * (1 + mimp);
  const market = roundHalfUp(marketExact);

  const cchg = (dieselRate - s.retailDieselBase) / s.retailDieselBase;
  const rimp = cchg * s.passThrough;
  const retailExact = s.retailBase * (1 + rimp);
  const retail = roundHalfUp(retailExact);

  const recommended = market + retail;
  const impact = s.currentTotal - recommended;

  return {
    dieselRate,
    marketChangePct: mchg,
    marketImpactPct: mimp,
    calculatedMarket: market,
    cumulativeChangePct: cchg,
    retailImpactPct: rimp,
    calculatedRetail: retail,
    recommended,
    impact,
    calculatedMarketExact: marketExact,
    calculatedRetailExact: retailExact,
    recommendedExact: marketExact + retailExact,
    netImpactExact: marketExact + retailExact - s.currentTotal,
  };
}

export function classifyAuditStatus(
  oldFreight: number,
  actual: number,
  expectedNew: number,
  expectedChangePct: number,
): 'Aligned' | 'Direction Mismatch' | 'Over Adjusted' | 'Under Adjusted' {
  const actualPct = ((actual - oldFreight) / oldFreight) * 100.0;
  const actualMovement = actual - oldFreight;
  const expectedMovement = expectedNew - oldFreight;

  if (Math.abs(actualPct - expectedChangePct) <= AUDIT_TOLERANCE_PP) {
    return 'Aligned';
  }

  const oppositeSigns =
    (actualMovement > 0 && expectedMovement < 0) ||
    (actualMovement < 0 && expectedMovement > 0);
  if (oppositeSigns && actualMovement !== 0 && expectedMovement !== 0) {
    return 'Direction Mismatch';
  }

  return Math.abs(actualMovement) > Math.abs(expectedMovement) ? 'Over Adjusted' : 'Under Adjusted';
}

export function calculateExpectedFreight(request: ExpectedFreightRequest): ExpectedFreightResult {
  if (request.oldHsd == null || request.currentHsd == null) {
    return { basisStatus: 'BASIS PENDING' };
  }

  const o = request.oldHsd;
  const n = request.currentHsd;
  const f = request.oldFreight;
  const impactPercent = request.impactPercent ?? 50.0;

  if (!Number.isFinite(o) || o <= 0) throw new Error('Old HSD is missing or zero.');
  if (!Number.isFinite(n) || n <= 0) throw new Error('Current HSD is missing or zero.');
  if (!Number.isFinite(f) || f <= 0) throw new Error('Old Freight is missing or zero.');
  if (!Number.isFinite(impactPercent) || impactPercent < 0 || impactPercent > 100) {
    throw new Error('Impact percent must be between 0 and 100.');
  }

  const d = n - o;
  const p = (d / o) * 100.0;
  const imp = (p * impactPercent) / 100.0;
  const er = (f * imp) / 100.0;
  const en = f + er;

  if (request.actualFreight == null) {
    return {
      basisStatus: 'CONFIRMED',
      hsdDifference: d,
      hsdChangePercent: p,
      expectedFreightChangePercent: imp,
      expectedIncDec: er,
      expectedNewFreight: en,
    };
  }

  const a = request.actualFreight;
  if (!Number.isFinite(a)) throw new Error('Actual freight must be a finite number.');

  return {
    basisStatus: 'CONFIRMED',
    hsdDifference: d,
    hsdChangePercent: p,
    expectedFreightChangePercent: imp,
    expectedIncDec: er,
    expectedNewFreight: en,
    actualFreight: a,
    actualVsExpectedDifference: a - en,
    auditStatus: classifyAuditStatus(f, a, en, imp),
  };
}

export function classifyAuditPp(actualPct: number, expectedPct: number): 'Aligned' | 'Direction Mismatch' | 'Over Adjusted' | 'Under Adjusted' {
  if (Math.abs(actualPct - expectedPct) <= AUDIT_TOLERANCE_PP) return 'Aligned';
  if (Math.sign(actualPct) !== Math.sign(expectedPct) && Math.abs(actualPct) > 0.01 && Math.abs(expectedPct) > 0.01) {
    return 'Direction Mismatch';
  }
  return Math.abs(actualPct) > Math.abs(expectedPct) ? 'Over Adjusted' : 'Under Adjusted';
}
