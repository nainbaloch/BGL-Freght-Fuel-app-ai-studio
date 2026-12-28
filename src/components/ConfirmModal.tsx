import React from 'react';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  message,
  confirmLabel = 'Yes, Confirm',
  cancelLabel = 'No, Cancel',
  danger = true,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 no-print">
      <div className="w-full max-w-md rounded-lg border border-[#CDD2DF] bg-white p-5 shadow-xl">
        <h3 className="text-[15px] font-bold text-[#16244A]">{title}</h3>
        <p className="mt-2 whitespace-pre-line text-[13px] text-[#1B2233]">{message}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded-md border border-[#CDD2DF] bg-white px-4 py-1.5 text-[12.5px] font-semibold text-[#16244A] hover:border-[#16244A]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`cursor-pointer rounded-md px-4 py-1.5 text-[12.5px] font-semibold text-white ${
              danger ? 'bg-[#A83246] hover:bg-[#8f293b]' : 'bg-[#16244A] hover:bg-[#223564]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
