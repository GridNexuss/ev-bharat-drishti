import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

type Props = {
  children: ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  icon?: LucideIcon;
};

export default function Panel({ children, className = '', title, subtitle, action, icon: Icon }: Props) {
  return (
    <div className={`glass-panel p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {Icon && <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-600"><Icon className="h-4 w-4" /></span>}
            <div>
              {title && <h3 className="text-sm font-bold text-forest-900">{title}</h3>}
              {subtitle && <p className="text-xs text-forest-500">{subtitle}</p>}
            </div>
          </div>
          {action}
        </div>
      )}
      {children}
    </div>
  );
}
