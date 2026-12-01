import type { LucideIcon } from 'lucide-react';

type Props = {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  action?: React.ReactNode;
};

export default function PageHeader({ title, subtitle, icon: Icon, action }: Props) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        {Icon && (
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-emerald-500 to-forest-600 text-white shadow-glow">
            <Icon className="h-5 w-5" />
          </span>
        )}
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-forest-900 sm:text-2xl">{title}</h1>
          {subtitle && <p className="text-sm text-forest-500">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}
