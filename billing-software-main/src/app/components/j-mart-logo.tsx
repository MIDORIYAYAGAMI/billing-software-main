import React from 'react';
import sherifBadge from '../../assets/logos/sherif_garments_badge_transparent.png';
import sherifFullLogo from '../../assets/logos/sherif_garments_logo.png';

interface JMartLogoProps {
  variant?: 'full' | 'monogram' | 'receipt' | 'badge' | 'image';
  className?: string;
  size?: number | string;
  showSubtitle?: boolean;
  subtitle?: string;
  useTransparent?: boolean;
}

export const JMartLogo: React.FC<JMartLogoProps> = ({
  variant = 'full',
  className = '',
  size,
  showSubtitle = true,
  subtitle = 'FINE QUALITY APPAREL',
}) => {
  if (variant === 'image') {
    return (
      <img
        src={sherifFullLogo}
        alt="Sherif Garments"
        className={`object-contain select-none ${className}`}
        style={size ? { width: size, height: size } : {}}
      />
    );
  }

  if (variant === 'monogram') {
    return (
      <img
        src={sherifBadge}
        alt="Sherif Garments"
        className={`object-contain select-none rounded-full ${className}`}
        style={size ? { width: size, height: size } : {}}
      />
    );
  }

  if (variant === 'receipt') {
    return (
      <div className={`flex items-center gap-3 select-none ${className}`}>
        <img
          src={sherifBadge}
          alt="Sherif Garments"
          className="w-12 h-12 flex-shrink-0 object-contain rounded-full"
        />
        <div className="flex flex-col text-left">
          <span className="font-black text-xl tracking-tight leading-none text-current">SHERIF GARMENTS</span>
          {showSubtitle && (
            <span className="text-[10px] font-bold tracking-widest uppercase opacity-75 mt-0.5">
              {subtitle}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (variant === 'badge') {
    return (
      <div className={`relative inline-flex items-center justify-center p-1.5 rounded-2xl bg-[#0B2147] shadow-md shadow-blue-950/30 ${className}`}>
        <img
          src={sherifBadge}
          alt="Sherif Garments"
          className="w-8 h-8 object-contain rounded-full"
        />
      </div>
    );
  }

  // Default: 'full'
  return (
    <div className={`flex items-center gap-3 select-none ${className}`}>
      <div className="flex-shrink-0 w-10 h-10 rounded-full bg-[#0B2147] flex items-center justify-center shadow-lg shadow-blue-950/20 p-0.5 transition-transform duration-300 hover:scale-105">
        <img
          src={sherifBadge}
          alt="Sherif Garments"
          className="w-full h-full object-contain rounded-full"
        />
      </div>

      <div className="overflow-hidden flex flex-col justify-center text-left">
        <div className="flex items-center gap-1.5 font-black text-base tracking-tight leading-tight text-[var(--text-primary)]">
          <span className="text-[#0B2147] dark:text-[#C59B4B]">SHERIF</span>
          <span>GARMENTS</span>
        </div>
        {showSubtitle && (
          <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)] truncate">
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
};

export const SherifGarmentsLogo = JMartLogo;
