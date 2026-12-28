import React from 'react';
import { Loader2 } from 'lucide-react';

interface LoadingOverlayProps {
  isBusy: boolean;
  message?: string;
}

export const LoadingOverlay: React.FC<LoadingOverlayProps> = ({ isBusy, message = 'Working...' }) => {
  if (!isBusy) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#16244A]/20 backdrop-blur-[1px] no-print">
      <div className="flex items-center gap-3 rounded-lg border border-[#E1E4EC] bg-white px-6 py-4 shadow-lg">
        <Loader2 className="h-5 w-5 animate-spin text-[#16244A]" />
        <span className="text-[13px] font-semibold text-[#16244A]">{message}</span>
      </div>
    </div>
  );
};
