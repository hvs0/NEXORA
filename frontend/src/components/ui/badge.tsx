import { cva, type VariantProps } from 'class-variance-authority';
import { type HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

const badgeVariants = cva('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium tracking-wide', {
  variants: {
    tone: {
      neutral: 'bg-[#EFE7DC] text-[#34271F]',
      accent: 'bg-[#D8C2A4]/60 text-[#211914]',
      strong: 'bg-[#34271F] text-[#FFFEFC]',
      outline: 'border border-[#B5A18C] text-[#34271F]',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
