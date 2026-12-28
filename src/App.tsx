import React, { useCallback, useState } from 'react';
import {
  Archive,
  Calculator,
  CalendarRange,
  ClipboardCheck,
  Clock,
  FileBarChart2,
  Fuel,
  LayoutDashboard,
  Mail,
  Menu,
  Scale,
  Settings,
  Truck,
  X,
} from 'lucide-react';
import { CalculatorDraft, DatabaseState, MenuItem, MenuName } from './types/models';
import { loadDatabase, saveDatabase } from './services/database';
import { DashboardPage } from './pages/DashboardPage';
import { CalculatorPage } from './pages/CalculatorPage';
import { FreightHistoryPage } from './pages/FreightHistoryPage';
import { HsdHistoryPage } from './pages/HsdHistoryPage';
import { RevisionReviewPage } from './pages/RevisionReviewPage';
import { DailyImpactSheetPage } from './pages/DailyImpactSheetPage';
import { FreightImpactPage } from './pages/FreightImpactPage';
import { DailyImpactPage } from './pages/DailyImpactPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { LoadingOverlay } from './components/LoadingOverlay';

const MENU_ITEMS: MenuItem[] = [
  { name: 'Dashboard', description: 'Live overview of freight rates, HSD prices, PSO sync, and workbook imports.' },
  { name: 'Calculator', description: 'Exact 50% HSD-to-freight formula calculator with save-to-history support.' },
  { name: 'Freight Rates', description: 'Date-wise freight rate revisions with add, edit, and soft-delete controls.' },
  { name: 'Fuel / Diesel', description: 'Date-wise HSD diesel price history and manual daily rate entry.' },
  { name: 'Freight Recommendation', description: 'BGL Freight Revision Review Report comparing actual and formula benchmarks.' },
  { name: 'Daily Impact', description: '13-column Daily Impact Sheet and 17-column Date wise Impact audit view.' },
  { name: 'Freight Impact', description: 'Monthly daywise freight impact report with Excel import and print/PDF export.' },
  { name: 'Reports', description: 'Approved 4-part Management Report summary and 21-day impact window.' },
  { name: 'Email', description: 'Email dispatch module (placeholder in original desktop application).' },
  { name: 'Automation', description: 'Scheduled automation module (placeholder in original desktop application).' },
  { name: 'Settings', description: 'System configuration module (placeholder in original desktop application).' },
  { name: 'Backup', description: 'Database backup & restore module (placeholder in original desktop application).' },
];

const MENU_ICONS: Record<MenuName, React.ReactNode> = {
  Dashboard: <LayoutDashboard className="h-4 w-4 shrink-0" />,
  Calculator: <Calculator className="h-4 w-4 shrink-0" />,
  'Freight Rates': <Truck className="h-4 w-4 shrink-0" />,
  'Fuel / Diesel': <Fuel className="h-4 w-4 shrink-0" />,
  'Freight Recommendation': <Scale className="h-4 w-4 shrink-0" />,
  'Daily Impact': <CalendarRange className="h-4 w-4 shrink-0" />,
  'Freight Impact': <ClipboardCheck className="h-4 w-4 shrink-0" />,
  Reports: <FileBarChart2 className="h-4 w-4 shrink-0" />,
  Email: <Mail className="h-4 w-4 shrink-0" />,
  Automation: <Clock className="h-4 w-4 shrink-0" />,
  Settings: <Settings className="h-4 w-4 shrink-0" />,
  Backup: <Archive className="h-4 w-4 shrink-0" />,
};

export function App() {
  const [db, setDb] = useState<DatabaseState>(() => loadDatabase());
  const [selectedMenu, setSelectedMenu] = useState<MenuName>('Dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [busy, setBusyState] = useState(false);
  const [busyMessage, setBusyMessage] = useState('Working...');
  const [draft, setDraft] = useState<CalculatorDraft | null>(null);

  const handleUpdateDb = useCallback((next: DatabaseState) => {
    setDb(next);
    saveDatabase(next);
  }, []);

  const setBusy = useCallback((isBusy: boolean, message?: string) => {
    setBusyState(isBusy);
    if (message) setBusyMessage(message);
  }, []);

  const handleEditToCalculator = useCallback((newDraft: CalculatorDraft) => {
    setDraft(newDraft);
    setSelectedMenu('Calculator');
  }, []);

  const handleClearDraft = useCallback(() => {
    setDraft(null);
  }, []);

  const activeItem = MENU_ITEMS.find((m) => m.name === selectedMenu) ?? MENU_ITEMS[0];

  const renderPage = () => {
    switch (selectedMenu) {
      case 'Dashboard':
        return <DashboardPage db={db} onUpdateDb={handleUpdateDb} setBusy={setBusy} />;
      case 'Calculator':
        return (
          <CalculatorPage
            db={db}
            onUpdateDb={handleUpdateDb}
            draft={draft}
            onClearDraft={handleClearDraft}
          />
        );
      case 'Freight Rates':
        return <FreightHistoryPage db={db} onUpdateDb={handleUpdateDb} />;
      case 'Fuel / Diesel':
        return <HsdHistoryPage db={db} onUpdateDb={handleUpdateDb} />;
      case 'Freight Recommendation':
        return <RevisionReviewPage db={db} />;
      case 'Daily Impact':
        return (
          <DailyImpactSheetPage
            db={db}
            onUpdateDb={handleUpdateDb}
            onEditToCalculator={handleEditToCalculator}
          />
        );
      case 'Freight Impact':
        return <FreightImpactPage db={db} onUpdateDb={handleUpdateDb} setBusy={setBusy} />;
      case 'Reports':
        return <DailyImpactPage db={db} />;
      case 'Email':
      case 'Automation':
      case 'Settings':
      case 'Backup':
        return <PlaceholderPage menuName={selectedMenu} />;
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F1F2F6] text-[#1B2233]">
      {/* Top Header */}
      <header className="flex shrink-0 items-center justify-between bg-[#073A66] px-5 py-3 text-white no-print">
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="cursor-pointer rounded p-1 text-white hover:bg-white/10 md:hidden"
            aria-label="Toggle menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <div className="rounded-md bg-white px-2.5 py-1 text-[17px] font-bold text-[#073A66]">
            BGL
          </div>
          <div>
            <h1 className="text-[16px] font-semibold leading-tight text-white md:text-[17px]">
              BGL Freight &amp; Fuel Monitoring System
            </h1>
            <p className="text-[11px] text-[#9DB8D2]">Bridgeline Global Logistics Pvt Ltd</p>
          </div>
        </div>
        <span className="text-[12px] text-[#B8CBE0]">v1.0.0</span>
      </header>

      {/* Body: Sidebar + Content */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Sidebar */}
        <aside
          className={`${
            mobileMenuOpen ? 'absolute inset-y-0 left-0 z-30 flex' : 'hidden md:flex'
          } w-[230px] shrink-0 flex-col overflow-y-auto bg-[#073A66] py-2.5 text-white no-print`}
        >
          <nav className="space-y-0.5 px-2">
            {MENU_ITEMS.map((item) => {
              const active = item.name === selectedMenu;
              return (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => {
                    setSelectedMenu(item.name);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-left text-[13px] font-semibold transition-colors ${
                    active
                      ? 'bg-[#1D5A8F] text-white'
                      : 'text-[#D6E3F0] hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {MENU_ICONS[item.name]}
                  <span className="truncate">{item.name}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Content */}
        <main className="min-w-0 flex-1 overflow-y-auto">{renderPage()}</main>
      </div>

      {/* Bottom Status Bar */}
      <footer className="shrink-0 border-t border-[#E1E4EC] bg-white px-4 py-1.5 text-[12px] text-[#68708A] no-print">
        {activeItem.description}
      </footer>

      <LoadingOverlay isBusy={busy} message={busyMessage} />
    </div>
  );
}

export default App;
