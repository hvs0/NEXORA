import Link from 'next/link';
import { Wordmark } from '@/components/site/brand';

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-6 text-center">
      <Wordmark />
      <h1 className="font-serif text-4xl text-[#211914]">This page does not exist.</h1>
      <p className="max-w-md text-[15px] text-[#34271F]/80">The link may be out of date. You can return to the overview.</p>
      <Link href="/" className="rounded-full bg-[#34271F] px-6 py-3 text-sm font-medium text-[#FFFEFC] hover:bg-[#211914]">
        Back to overview
      </Link>
    </div>
  );
}
