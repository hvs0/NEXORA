import Link from 'next/link';

export function Wordmark({ className }: { className?: string }) {
  return (
    <Link href="/" className={`font-serif text-lg tracking-[0.28em] text-[#211914] ${className ?? ''}`}>
      NEXORA
    </Link>
  );
}
