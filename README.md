# BGL Freight & Fuel Monitoring System (Web)

Migrated web edition of **Bridgeline Global Logistics Pvt Ltd**'s `BGLFreightFuel` desktop application (originally C# / .NET 8 WPF), rewritten in **React + TypeScript + Vite + Tailwind CSS** with an **Express** backend proxy.

## Features Ported

- **Dashboard**: Live freight/HSD KPIs, latest Freight Recommendation snapshot, database health counters, read-only Excel workbook import (`.xlsx` / `.xlsm` / `.xls`), and live PSO POL archive sync (`POST /api/pso/sync`).
- **Calculator**: Exact 50% HSD-to-freight formula calculator replicating the source sheet view and detailed breakdown, with Save to History support.
- **Freight Rates**: Date-wise freight rate revision history with add, edit, and soft-delete confirmation modal.
- **Fuel / Diesel**: Date-wise HSD diesel price history with manual entry, edit, and soft-delete.
- **Freight Recommendation**: BGL Freight Revision Review Report with 4 summary cards, Calculation/Value/Recommendation panel, and newest-first revision audit table.
- **Daily Impact**: Two-tab view containing the 13-column Daily Impact Sheet (21-day window) and the 17-column Date wise Impact Audit (filters, recommendation trail, Edit→Calculator, Delete, CSV export with formula-injection neutralization).
- **Freight Impact**: Monthly daywise freight impact report with manual daily tonnage CRUD, trip Excel import, zero-ton day padding showing applicable rate, period summaries, optional Market/Retail split, and print/PDF preview (`A4`/`A3 Landscape`).
- **Reports**: Approved 4-part Management Report summary with live formula strings and 21-day impact window.
- **Placeholder Modules**: `Email`, `Automation`, `Settings`, and `Backup` remain placeholders matching the original desktop application.

## Locked Business Rules

- 50% diesel pass-through; audit tolerance ±0.50pp; `ROUND_HALF_UP` rounding.
- Approved defaults: Market `3128` @ HSD `403.32`, Retail actual `575`, Current total `3703`, Original Retail base `500` @ HSD `255.14`.
- Retail formula always calculates cumulatively from `500 @ 255.14`.
- PSO sync is append-only with backdated, mismatch, >15% jump, and future-date sanity checks.

## Architecture & Persistence

- **Browser Storage**: Application data persists locally in the browser (`localStorage` key `bgl_freight_fuel_db_v1`) starting empty with no mock data — import an approved Excel workbook or add entries directly.
- **Backend Proxy**: `server.ts` serves the Vite app on port `3000` (`0.0.0.0`) and provides `/api/health` and `/api/pso/sync` (fetching and parsing `https://psopk.com/fuel-prices/pol/archives`).

## Development

```bash
npm install
npm run dev      # starts Express + Vite on http://0.0.0.0:3000
npm run lint     # tsc --noEmit
npm run build    # vite build
npm start        # node server.ts (Node 22+)
```
