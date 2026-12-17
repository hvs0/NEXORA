import { type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Neutral alert. The palette has no red, so severity is conveyed by weight, an icon glyph and text. */
export function Alert({
  title,
  children,
  tone = 'info',
  className,
}: {
  title: string;
  children?: ReactNode;
  tone?: 'info' | 'warning';
  className?: string;
}) {
  return (
    <div
      role={tone === 'warning' ? 'alert' : 'status'}
      className={cn(
        'rounded-2xl border px-5 py-4',
        tone === 'warning' ? 'border-[#987552] bg-[#EFE7DC] text-[#211914]' : 'border-[#D8C2A4] bg-[#F7F3ED] text-[#34271F]',
        className,
      )}
    >
      <p className="font-medium">
        <span aria-hidden="true" className="mr-2">{tone === 'warning' ? '!' : 'i'}</span>
        {title}
      </p>
      {children ? <div className="mt-1.5 text-sm leading-relaxed text-[#34271F]/85">{children}</div> : null}
    </div>
  );
}
