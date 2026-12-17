import { type ReactNode } from 'react';
import { Card } from '@/components/ui/card';

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <Card className="flex flex-col items-start gap-3 p-8">
      <h3 className="font-serif text-lg text-[#211914]">{title}</h3>
      {children ? <div className="max-w-xl text-sm leading-relaxed text-[#34271F]/80">{children}</div> : null}
      {action}
    </Card>
  );
}
