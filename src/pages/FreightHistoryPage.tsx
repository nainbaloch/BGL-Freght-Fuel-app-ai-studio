import React, { useMemo, useState } from 'react';
import { DatabaseState } from '../types/models';
import {
  addFreightRate,
  readFreightAuditSnapshot,
  softDeleteFreightByDate,
  updateFreightRate,
} from '../services/database';
import { fmtMoney, fmtNum, fmtPc, parseFiniteNumber, todayIso } from '../utils/fmt';
import { ConfirmModal } from '../components/ConfirmModal';

interface FreightHistoryPageProps {
  db: DatabaseState;
  onUpdateDb: (next: DatabaseState) => void;
}

interface RowItem {
  id: number;
  rowDate: string;
  oldFreight: string;
  newFreight: string;
  changeRs: string;
  changeNegative: boolean;
  changePct: string;
  note: string;
  marketVal: number;
  retailVal: number;
}

export const FreightHistoryPage: React.FC<FreightHistoryPageProps> = ({ db, onUpdateDb }) => {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formDate, setFormDate] = useState(todayIso());
  const [formMarket, setFormMarket] = useState('');
  const [formRetail, setFormRetail] = useState('');
  const [formRemarks, setFormRemarks] = useState('');
  const [formError, setFormError] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<RowItem | null>(null);

  const rows: RowItem[] = useMemo(() => {
    const snap = readFreightAuditSnapshot(db);
    return [...snap.freight]
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((f) => {
        const change = f.oldFreight != null ? f.newFreight - f.oldFreight : null;
        return {
          id: f.id,
          rowDate: f.date,
          oldFreight: f.oldFreight != null ? fmtMoney(f.oldFreight) : '—',
          newFreight: fmtMoney(f.newFreight),
          changeRs: change != null ? fmtMoney(change) : '—',
          changeNegative: change != null && change < 0,
          changePct:
            change != null && f.oldFreight != null && f.oldFreight > 0
              ? fmtPc((change / f.oldFreight) * 100.0)
              : '—',
          note: f.note,
          marketVal: f.newMarket ?? 0,
          retailVal: f.newRetail ?? 0,
        };
      });
  }, [db]);

  const formTotalDisplay = useMemo(() => {
    const m = parseFiniteNumber(formMarket);
    const r = parseFiniteNumber(formRetail);
    return m != null && r != null ? fmtNum(m + r, 2) : '—';
  }, [formMarket, formRetail]);

  const openAdd = () => {
    setEditingId(null);
    setFormDate(todayIso());
    setFormMarket('');
    setFormRetail('');
    setFormRemarks('');
    setFormError('');
    setIsFormOpen(true);
  };

  const openEdit = (row: RowItem) => {
    setEditingId(row.id);
    setFormDate(row.rowDate);
    setFormMarket(String(row.marketVal || ''));
    setFormRetail(String(row.retailVal || ''));
    setFormRemarks(row.note);
    setFormError('');
    setIsFormOpen(true);
  };

  const handleSave = () => {
    setFormError('');
    if (!formDate) {
      setFormError('Effective date is required.');
      return;
    }
    const m = parseFiniteNumber(formMarket);
    const r = parseFiniteNumber(formRetail);
    if (m == null || r == null || m <= 0 || r <= 0) {
      setFormError('Market and Retail must both be valid positive numbers.');
      return;
    }
    try {
      const next =
        editingId != null
          ? updateFreightRate(db, editingId, formDate, m, r, formRemarks)
          : addFreightRate(db, formDate, m, r, formRemarks);
      onUpdateDb(next);
      setIsFormOpen(false);
      const msg = editingId != null ? 'Entry updated ✓' : 'New freight rate added ✓';
      setSaveStatus(msg);
      setTimeout(() => setSaveStatus((p) => (p === msg ? '' : p)), 3200);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const next = softDeleteFreightByDate(db, deleteTarget.rowDate);
    onUpdateDb(next);
    const msg = `Deleted ${deleteTarget.rowDate}`;
    setDeleteTarget(null);
    setSaveStatus(msg);
    setTimeout(() => setSaveStatus((p) => (p === msg ? '' : p)), 3200);
  };

  return (
    <div className="space-y-3.5 px-6 py-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif-wt text-[21px] font-semibold text-[#1B2233]">
            Freight rate history
          </h2>
          <p className="mt-1 text-[12.5px] text-[#68708A]">
            Date-wise actual rate supplied by management, plus anything saved from the Calculator
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="cursor-pointer rounded-md bg-[#16244A] px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-[#223564]"
        >
          Add New Rate
        </button>
      </div>

      {saveStatus && <p className="text-[12px] font-semibold text-[#146C52]">{saveStatus}</p>}
      <p className="text-[11.5px] text-[#68708A]">
        {rows.length > 0
          ? `${rows.length} freight revisions (newest first)`
          : 'No data — import the approved workbook from the Dashboard or click Add New Rate'}
      </p>

      {isFormOpen && (
        <div className="rounded-lg border border-[#E1E4EC] bg-white px-[18px] py-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[13px] font-bold text-[#16244A]">
              {editingId != null ? `Edit Freight Rate — ${formDate}` : 'Add New Freight Rate'}
            </h3>
            <button
              type="button"
              onClick={() => setIsFormOpen(false)}
              className="cursor-pointer rounded border border-[#CDD2DF] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#16244A]"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Effective date</label>
              <input
                type="date"
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
                className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Market / Local Freight (Rs/T)</label>
              <input
                type="text"
                value={formMarket}
                onChange={(e) => setFormMarket(e.target.value)}
                className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Retail Freight (Rs/T)</label>
              <input
                type="text"
                value={formRetail}
                onChange={(e) => setFormRetail(e.target.value)}
                className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Total (auto: Market + Retail)</label>
              <div className="font-mono-wt flex h-[34px] items-center text-[14px] font-bold text-[#146C52]">
                {formTotalDisplay}
              </div>
            </div>
          </div>
          <div className="mt-3">
            <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Remarks / Note (optional)</label>
            <input
              type="text"
              value={formRemarks}
              onChange={(e) => setFormRemarks(e.target.value)}
              className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
            />
          </div>
          {formError && <p className="mt-2 text-[12px] font-semibold text-[#A83246]">{formError}</p>}
          <button
            type="button"
            onClick={handleSave}
            className="mt-3 cursor-pointer rounded-md bg-[#16244A] px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[#223564]"
          >
            Save Rate
          </button>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-[#E1E4EC] bg-white">
        <table className="w-full min-w-[820px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[#CDD2DF] bg-[#F7F8FB] text-[10px] font-semibold text-[#68708A]">
              <th className="px-3 py-2.5">EFFECTIVE DATE</th>
              <th className="px-3 py-2.5 text-right">OLD FREIGHT</th>
              <th className="px-3 py-2.5 text-right">NEW FREIGHT</th>
              <th className="px-3 py-2.5 text-right">CHANGE RS</th>
              <th className="px-3 py-2.5 text-right">CHANGE %</th>
              <th className="px-3 py-2.5">SOURCE / NOTE</th>
              <th className="px-3 py-2.5 text-right">ACTIONS</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E1E4EC] text-[12px]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#9AA1B5]">
                  No freight rates recorded yet.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-[#F7F8FB]">
                  <td className="px-3 py-2 font-medium text-[#1B2233]">{r.rowDate}</td>
                  <td className="font-mono-wt px-3 py-2 text-right">{r.oldFreight}</td>
                  <td className="font-mono-wt px-3 py-2 text-right font-semibold">{r.newFreight}</td>
                  <td
                    className={`font-mono-wt px-3 py-2 text-right font-semibold ${
                      r.changeNegative ? 'text-[#A83246]' : 'text-[#146C52]'
                    }`}
                  >
                    {r.changeRs}
                  </td>
                  <td className="font-mono-wt px-3 py-2 text-right">{r.changePct}</td>
                  <td className="max-w-[380px] px-3 py-2 text-[11.5px] text-[#68708A]">{r.note}</td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(r)}
                        className="cursor-pointer rounded border border-[#CDD2DF] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#16244A] hover:border-[#16244A]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(r)}
                        className="cursor-pointer rounded border border-[#F8E9EC] bg-[#F8E9EC] px-2.5 py-1 text-[11px] font-semibold text-[#A83246] hover:border-[#A83246]"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ConfirmModal
        open={deleteTarget != null}
        title="Delete Confirm - Cross Check"
        message={
          deleteTarget
            ? `Do you really want to DELETE this freight rate?\n\nDate: ${deleteTarget.rowDate}\nTotal: ${deleteTarget.newFreight} | Retail: Rs ${fmtNum(deleteTarget.retailVal, 2)}`
            : ''
        }
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
