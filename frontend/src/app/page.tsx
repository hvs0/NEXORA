import Link from 'next/link';
import { FadeIn } from '@/components/motion/fade-in';
import { Wordmark } from '@/components/site/brand';

export const metadata = {
  title: 'Cloud-connected wearable management',
  description: 'Manage your paired devices and review transfers from one calm, cloud-connected place.',
};

const PILLARS = [
  {
    title: 'Pair from one screen',
    body: 'Generate a one-time pairing code here, then scan it from the NEXORA Android or desktop app. Each paired device can be revoked at any time.',
  },
  {
    title: 'Follow transfers in the cloud',
    body: 'Transfer records, byte progress and SHA-256 checksums are stored by the API so you can review what moved, and when.',
  },
  {
    title: 'Stay informed',
    body: 'Notifications are created when a device or client changes state. Wearable telemetry in this app is clearly labelled as simulated.',
  },
] as const;

const LIMITS = [
  'Connect to Bluetooth, Wi-Fi or any local network device.',
  'Read or write files on your computer or phone.',
  'Start, pause or resume a local file transfer.',
  'Answer or reject calls, or mirror notifications from a phone.',
] as const;

export default function LandingPage() {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Wordmark />
        <nav aria-label="Primary" className="flex items-center gap-3">
          <Link href="/login" className="rounded-full px-4 py-2 text-sm text-[#34271F] hover:bg-[#EFE7DC]">
            Sign in
          </Link>
          <Link
            href="/register"
            className="inline-flex h-9 items-center rounded-full bg-[#34271F] px-4 text-sm font-medium text-[#FFFEFC] transition-colors hover:bg-[#211914]"
          >
            Create account
          </Link>
        </nav>
      </header>

      <main id="main">
        <section className="mx-auto grid max-w-6xl gap-16 px-6 pb-24 pt-16 md:grid-cols-[1.25fr_1fr] md:items-center md:pt-24">
          <FadeIn>
            <p className="text-xs font-medium uppercase tracking-[0.24em] text-[#987552]">Cloud-connected management</p>
            <h1 className="mt-6 font-serif text-5xl leading-[1.05] text-[#211914] md:text-6xl">
              Your wearables, in one quiet place.
            </h1>
            <p className="mt-8 max-w-xl text-lg leading-relaxed text-[#34271F]/85">
              NEXORA is the cloud side of your device ecosystem. Pair your phone and computer, review what has been
              transferred, and keep an eye on the state of your accounts, without a cluttered dashboard.
            </p>
            <div className="mt-10 flex flex-wrap gap-4">
              <Link
                href="/register"
                className="inline-flex h-12 items-center rounded-full bg-[#34271F] px-8 text-base font-medium text-[#FFFEFC] transition-colors hover:bg-[#211914]"
              >
                Create account
              </Link>
              <Link
                href="/login"
                className="inline-flex h-12 items-center rounded-full border border-[#B5A18C] bg-[#FFFEFC] px-8 text-base font-medium text-[#34271F] transition-colors hover:bg-[#EFE7DC]"
              >
                Sign in
              </Link>
            </div>
          </FadeIn>

          <FadeIn delay={0.1}>
            <aside
              aria-label="How NEXORA fits together"
              className="rounded-[28px] border border-[#D8C2A4]/70 bg-[#EFE7DC] p-10 shadow-[0_1px_2px_rgba(52,39,31,0.06),0_24px_48px_-24px_rgba(52,39,31,0.25)]"
            >
              <p className="font-serif text-2xl leading-snug text-[#211914]">Cloud for accounts and records. Apps for the hardware.</p>
              <ol className="mt-8 space-y-6 text-[15px] leading-relaxed text-[#34271F]/90">
                <li className="flex gap-4">
                  <span className="font-serif text-[#987552]">I</span>
                  <span>This website manages your account, pairing codes and the records the apps send to the cloud.</span>
                </li>
                <li className="flex gap-4">
                  <span className="font-serif text-[#987552]">II</span>
                  <span>The Android and Windows apps talk to your devices and to each other on your local network.</span>
                </li>
                <li className="flex gap-4">
                  <span className="font-serif text-[#987552]">III</span>
                  <span>Files move directly between your own devices. The browser never touches them.</span>
                </li>
              </ol>
            </aside>
          </FadeIn>
        </section>

        <section className="border-y border-[#D8C2A4]/60 bg-[#EFE7DC]/50">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 py-20 md:grid-cols-3">
            {PILLARS.map((pillar, index) => (
              <FadeIn key={pillar.title} delay={index * 0.08}>
                <h2 className="font-serif text-2xl text-[#211914]">{pillar.title}</h2>
                <p className="mt-4 text-[15px] leading-relaxed text-[#34271F]/85">{pillar.body}</p>
              </FadeIn>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-6 py-24">
          <div className="grid gap-12 md:grid-cols-[1fr_1.2fr]">
            <FadeIn>
              <h2 className="font-serif text-3xl text-[#211914] md:text-4xl">What this website deliberately does not do.</h2>
              <p className="mt-5 max-w-md text-[15px] leading-relaxed text-[#34271F]/85">
                A web page cannot reach the hardware around you, and NEXORA does not pretend otherwise. The limits below are
                by design and are the reason the desktop and Android apps exist.
              </p>
            </FadeIn>
            <FadeIn delay={0.1}>
              <ul className="divide-y divide-[#D8C2A4]/70 rounded-2xl border border-[#D8C2A4]/70 bg-[#FFFEFC]">
                {LIMITS.map((item) => (
                  <li key={item} className="flex items-start gap-4 px-6 py-5 text-[15px] text-[#34271F]">
                    <span aria-hidden="true" className="mt-1 text-[#987552]">
                      —
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </FadeIn>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-6xl flex-col gap-3 border-t border-[#D8C2A4]/60 px-6 py-10 text-sm text-[#34271F]/75 md:flex-row md:justify-between">
        <span>© NEXORA. Cloud management interface.</span>
        <span>Wearable telemetry shown in the app is simulated unless a device reports live data.</span>
      </footer>
    </div>
  );
}
