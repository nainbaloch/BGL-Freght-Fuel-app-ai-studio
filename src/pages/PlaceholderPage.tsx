import React from 'react';
import { MenuName } from '../types/models';

interface PlaceholderPageProps {
  menuName: MenuName;
}

export const PlaceholderPage: React.FC<PlaceholderPageProps> = ({ menuName }) => {
  return (
    <div className="p-6 md:p-7">
      <div className="max-w-[720px] rounded-xl border border-[#E1E4EC] bg-white px-7 py-6">
        <h2 className="text-[20px] font-bold text-[#073A66]">{menuName}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-[#68708A]">
          This module is a placeholder in the original desktop application and is not yet
          implemented. Core monitoring modules — Dashboard, Calculator, Freight Rates, Fuel /
          Diesel, Freight Recommendation, Daily Impact, Freight Impact, and Reports — are fully
          active.
        </p>
      </div>
    </div>
  );
};
