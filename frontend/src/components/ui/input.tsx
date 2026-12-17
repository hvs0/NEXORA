import { forwardRef, type InputHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        'h-11 w-full rounded-xl border border-[#B5A18C] bg-[#FFFEFC] px-4 text-[15px] text-[#211914] placeholder:text-[#34271F]/50 focus-visible:border-[#987552] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#987552] aria-[invalid=true]:border-[#211914] aria-[invalid=true]:bg-[#EFE7DC]',
        className,
      )}
      {...props}
    />
  );
});
