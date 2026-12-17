import { type ReactNode } from 'react';

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="max-w-2xl">
        {eyebrow ? <p className="text-xs font-medium uppercase tracking-[0.22em] text-[#987552]">{eyebrow}</p> : null}
        <h1 className="mt-2 font-serif text-3xl text-[#211914] md:text-4xl">{title}</h1>
        {description ? <div className="mt-3 text-[15px] leading-relaxed text-[#34271F]/80">{description}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-3">{actions}</div> : null}
    </header>
  );
}
