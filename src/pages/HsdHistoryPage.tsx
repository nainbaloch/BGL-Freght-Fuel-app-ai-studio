import React, { useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { DatabaseState } from '../types/models';
import {
  addManualHsd,
  readFreightAuditSnapshot,
  softDeleteManualHsd,
  updateManualHsd,
} from '../services/database';
import { fmtNum, fmtPc, parseFiniteNumber, todayIso } from '../utils/fmt';
import { ConfirmModal } from '../components/ConfirmModal';

interface HsdHistoryPageProps {
  db: DatabaseState;
  onUpdateDb: (next: DatabaseState) => void;
}

interface HsdRowItem {
  id: number;
  start: string;
  end: string;
  oldHsd: number;
  newHsd: number;
  diff: number;
  pct: number;
  flag: string;
}

export const HsdHistoryPage: React.FC<HsdHistoryPageProps> = ({ db, onUpdateDb }) => {
  const [newStart, setNewStart] = useState(todayIso());
  const [newEnd, setNewEnd] = useState(todayIso());
  const [newOld, setNewOld] = useState('');
  const [newCurrent, setNewCurrent] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [addError, setAddError] = useState('');

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editOld, setEditOld] = useState('');
  const [editNew, setEditNew] = useState('');
  const [editError, setEditError] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<HsdRowItem | null>(null);

  const rows: HsdRowItem[] = useMemo(() => {
    const snap = readFreightAuditSnapshot(db);
    return snap.hsd.map((x) => ({
      id: x.id,
      start: x.start,
      end: x.end,
      oldHsd: x.oldHsd,
      newHsd: x.newHsd,
      diff: x.diff,
      pct: x.pct,
      flag: x.flag || 'OK',
    }));
  }, [db]);

  const handleAdd = () => {
    setAddError('');
    const o = parseFiniteNumber(newOld);
    const n = parseFiniteNumber(newCurrent);
    if (!newStart || !newEnd || o == null || n == null) {
      setAddError('Please fill Start date, End date, Old HSD and Current HSD.');
      return;
    }
    onUpdateDb(addManualHsd(db, newStart, newEnd, o, n));
    setNewOld('');
    setNewCurrent('');
    const msg = 'HSD rate added ✓ — recommendation updated';
    setSaveStatus(msg);
    setTimeout(() => setSaveStatus((p) => (p === msg ? '' : p)), 3200);
  };

  const openEdit = (r: HsdRowItem) => {
    setEditingId(r.id);
    setEditStart(r.start);
    setEditEnd(r.end);
    setEditOld(String(r.oldHsd));
    setEditNew(String(r.newHsd));
    setEditError('');
  };

  const handleSaveEdit = () => {
    setEditError('');
    const o = parseFiniteNumber(editOld);
    const n = parseFiniteNumber(editNew);
    if (!editStart || !editEnd || o == null || n == null || editingId == null) {
      setEditError('Please fill all fields correctly.');
      return;
    }
    try {
      onUpdateDb(updateManualHsd(db, editingId, editStart, editEnd, o, n));
      setEditingId(null);
      const msg = 'HSD rate updated ✓';
      setSaveStatus(msg);
      setTimeout(() => setSaveStatus((p) => (p === msg ? '' : p)), 3200);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err));
    }
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    onUpdateDb(softDeleteManualHsd(db, deleteTarget.id));
    setDeleteTarget(null);
    const msg = 'HSD rate deleted ✓';
    setSaveStatus(msg);
    setTimeout(() => setSaveStatus((p) => (p === msg ? '' : p)), 3200);
  };

  return (
    <div className="mx-auto max-w-[1200px] space-y-3.5 px-6 py-5">
      <div>
        <h2 className="font-serif-wt text-[21px] font-semibold text-[#1B2233]">HSD rate history</h2>
        <p className="mt-1 text-[12.5px] text-[#68708A]">
          Date-wise HSD values — update this daily, independent of any freight change
        </p>
        <p className="mt-1 text-[11.5px] text-[#68708A]">
          {rows.length > 0
            ? `${rows.length} HSD entries`
            : 'No data — import the approved workbook from the Dashboard or add a row below'}
        </p>
      </div>

      {/* Add Today's HSD Rate */}
      <div className="rounded-lg border border-[#E1E4EC] bg-white px-[18px] py-4">
        <div className="mb-2.5 text-[11.5px] font-semibold uppercase tracking-wide text-[#68708A]">
          Add Today&apos;s HSD Rate
        </div>
        <div className="grid grid-cols-2 items-end gap-2.5 md:grid-cols-5">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Start date</label>
            <input
              type="date"
              value={newStart}
              onChange={(e) => setNewStart(e.target.value)}
              className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#68708A]">End date</label>
            <input
              type="date"
              value={newEnd}
              onChange={(e) => setNewEnd(e.target.value)}
              className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Old HSD</label>
            <input
              type="text"
              value={newOld}
              onChange={(e) => setNewOld(e.target.value)}
              className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Current HSD</label>
            <input
              type="text"
              value={newCurrent}
              onChange={(e) => setNewCurrent(e.target.value)}
              className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
            />
          </div>
          <button
            type="button"
            onClick={handleAdd}
            className="cursor-pointer rounded-md bg-[#16244A] px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-[#223564]"
          >
            Add row
          </button>
        </div>
        {addError && <p className="mt-2 text-[12px] font-semibold text-[#A83246]">{addError}</p>}
        {saveStatus && <p className="mt-2 text-[12px] font-semibold text-[#146C52]">{saveStatus}</p>}
      </div>

      {/* Edit Form */}
      {editingId != null && (
        <div className="rounded-lg border border-[#E1E4EC] bg-white px-[18px] py-4">
          <div className="mb-2.5 text-[11.5px] font-semibold uppercase tracking-wide text-[#68708A]">
            Edit HSD Rate
          </div>
          <div className="grid grid-cols-2 items-end gap-2.5 md:grid-cols-5">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Start date</label>
              <input
                type="date"
                value={editStart}
                onChange={(e) => setEditStart(e.target.value)}
                className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#68708A]">End date</label>
              <input
                type="date"
                value={editEnd}
                onChange={(e) => setEditEnd(e.target.value)}
                className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Old HSD</label>
              <input
                type="text"
                value={editOld}
                onChange={(e) => setEditOld(e.target.value)}
                className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#68708A]">Current HSD</label>
              <input
                type="text"
                value={editNew}
                onChange={(e) => setEditNew(e.target.value)}
                className="w-full rounded border border-[#CDD2DF] bg-white px-2 py-1.5 text-[12.5px]"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSaveEdit}
                className="cursor-pointer rounded-md bg-[#16244A] px-3 py-2 text-[12.5px] font-semibold text-white hover:bg-[#223564]"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="cursor-pointer rounded-md border border-[#CDD2DF] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#16244A]"
              >
                Cancel
              </button>
            </div>
          </div>
          {editError && <p className="mt-2 text-[11.5px] font-semibold text-[#A83246]">{editError}</p>}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-[#E1E4EC] bg-white">
        <table className="w-full min-w-[780px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[#CDD2DF] bg-[#F7F8FB] text-[10px] font-semibold text-[#68708A]">
              <th className="px-3 py-2.5">START</th>
              <th className="px-3 py-2.5">END</th>
              <th className="px-3 py-2.5 text-right">OLD HSD</th>
              <th className="px-3 py-2.5 text-right">CURRENT HSD</th>
              <th className="px-3 py-2.5 text-right">DIFFERENCE</th>
              <th className="px-3 py-2.5 text-right">CHANGE %</th>
              <th className="px-3 py-2.5">DATA FLAG</th>
              <th className="px-3 py-2.5 text-center">ACTIONS</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E1E4EC] text-[12px]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-[#9AA1B5]">
                  No HSD rates recorded yet.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-[#F7F8FB]">
                  <td className="px-3 py-2">{r.start}</td>
                  <td className="px-3 py-2">{r.end}</td>
                  <td className="font-mono-wt px-3 py-2 text-right">{fmtNum(r.oldHsd, 2)}</td>
                  <td className="font-mono-wt px-3 py-2 text-right font-semibold">{fmtNum(r.newHsd, 2)}</td>
                  <td
                    className={`font-mono-wt px-3 py-2 text-right font-semibold ${
                      r.diff < 0 ? 'text-[#A83246]' : 'text-[#146C52]'
                    }`}
                  >
                    {r.diff >= 0 ? '+' : ''}
                    {fmtNum(r.diff, 2)}
                  </td>
                  <td
                    className={`font-mono-wt px-3 py-2 text-right font-semibold ${
                      r.pct < 0 ? 'text-[#A83246]' : 'text-[#146C52]'
                    }`}
                  >
                    {fmtPc(r.pct)}
                  </td>
                  <td className="px-3 py-2 text-[11.5px] text-[#68708A]">{r.flag}</td>
                  <td className="px-3 py-2 text-center">
                    <div className="inline-flex gap-1">
                      <button
                        type="button"
                        title="Edit"
                        onClick={() => openEdit(r)}
                        className="cursor-pointer rounded border border-[#E1E4EC] p-1.5 text-[#68708A] hover:border-[#16244A] hover:text-[#16244A]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Delete"
                        onClick={() => setDeleteTarget(r)}
                        className="cursor-pointer rounded border border-[#E1E4EC] p-1.5 text-[#68708A] hover:border-[#A83246] hover:text-[#A83246]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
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
            ? `Do you really want to DELETE this HSD rate?\n\nStart: ${deleteTarget.start} | End: ${deleteTarget.end}\nOld HSD: ${fmtNum(deleteTarget.oldHsd, 2)} | Current HSD: ${fmtNum(deleteTarget.newHsd, 2)}`
            : ''
        }
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
