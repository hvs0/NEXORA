# Hosting Comparison

**Status: research only.** Nothing has been created, deployed or paid for. Each provider needs your explicit approval before an account is opened or a paid plan is enabled.

Prices were checked against search summaries on the dates shown. Free tiers change often, and several sources disagree, so **confirm each figure on the provider's own pricing page before deciding.** INR figures use an assumed rate of ₹88 per US dollar and are estimates only.

## What NEXORA actually needs

| Need | Required? | Why |
|---|---|---|
| Node.js (NestJS) backend | yes | `backend/` |
| PostgreSQL | yes | Prisma schema, 2 migrations |
| Redis | **no** | not referenced anywhere in the code. The rate limiter and realtime fan-out are in-process. Add Redis only if the backend is scaled to more than one instance |
| File storage | **yes, for production** | the backend writes transfers to local disk (`TRANSFER_STORAGE_DIR`). Ephemeral disks lose files on redeploy |
| Website (Next.js) | yes | `frontend/` |

## Backend hosting

| Provider | Free option (sourced) | Paid entry (sourced) | Sleep / limits | Notes |
|---|---|---|---|---|
| **Render** | Hobby web services are free; free services spin down after 15 min idle and lose local disk on restart or redeploy | Pro: $25 per user per month (≈ ₹2,200). Paid instances (Starter tier) stay always on; exact Starter price not confirmed | Free: no persistent disks; no private network | Good for a trial backend. Not suitable for stored transfer files on free tier |
| **Railway** | Trial credit only, per conflicting sources; one source describes $5 of monthly usage on a free plan | Hobby: $5 per month (≈ ₹440), including $5 of usage; overage billed | Services can sleep on free plan | Usage-based billing; a long-running API will cost roughly the subscription plus usage. Plan changes have happened, so check the current page |
| **Fly.io** | **No standing free allowance for new accounts**; a short trial (about 2 VM hours or 7 days, whichever is first) | pay-as-you-go per second; smallest always-on machine reported at about $2.19 per month (≈ ₹190), plus volumes and IPv4 | Volumes persist data; regions include India (unverified) | Strong persistent-volume story; cost predictability needs care |

**Recommendation for the backend:** Render for a no-cost evaluation. Move to a paid always-on plan (Render Starter, or Fly.io with a volume) before any real users, because transfer files must persist.

## Website hosting

| Provider | Free option (sourced) | Paid entry (sourced) | Limits | Notes |
|---|---|---|---|---|
| **Vercel** | Hobby plan | Pro: $20 per user per month (≈ ₹1,760) with $20 usage credit | **Hobby is for non-commercial personal use only.** Commercial use requires Pro | Best Next.js fit. A commercial NEXORA product needs Pro |
| **Render** (static or web service) | Free | Pro: $25 per user per month | Free web service spins down | Keeps the website and API on one provider |
| **Cloudflare Pages** | not researched in this pass | not researched | not researched | candidate for static export; NEXORA uses server routes for sessions, so it would need an adapter. Verify before choosing |

**Recommendation for the website:** Vercel Pro once the product is commercial. For a non-commercial trial, Vercel Hobby is acceptable under its terms.

## Database

| Provider | Free option (sourced) | Paid entry (sourced) | Limits | Notes |
|---|---|---|---|---|
| **Neon** | Free plan, no card: 100 projects, 100 CU-hours per project per month, 1 GB storage (per project and account caps). No overage billing on free; writes fail past 1 GB | usage-based, no monthly minimum; Launch $0.106 per CU-hour, Scale $0.222 per CU-hour, $0.35 per GB-month storage | Scale-to-zero after idle; sources disagree on the idle time (5 minutes reported) | Already used for development history; the NEXORA backend connects through the standard Prisma URL. Do not share the dev database with production |
| **Supabase** | Free plan: 2 active projects; projects **pause after 1 week of low database activity** | Pro: $25 per month (≈ ₹2,200); paid projects are not paused for inactivity | Free tier pausing is a poor fit for an API that must stay available | Includes auth and storage products, which NEXORA does not use |

**Recommendation for the database:** Neon for staging, since its free plan does not pause projects. Use a paid Neon plan for production, with point-in-time backups confirmed on the plan you choose.

## Redis

Not required by the current code. Do not provision Redis until the backend runs more than one instance. When needed, a managed Redis with a free tier should be compared at that time; no provider has been researched for this pass.

## File storage for transfers

Required before production. Options not yet researched in detail: S3-compatible object storage (Cloudflare R2, Backblaze B2, AWS S3) or the backend host's persistent volume (Fly.io volumes). Decide after the LAN transfer milestone, because local transfers do not use server storage at all.

## Latency for Indian users

Choose a region close to India. Regions and their latency have not been measured in this pass. Verify with a test from an Indian network before committing: Render Singapore, Fly.io Mumbai (Bombay, unverified), Neon `ap-southeast-1` (Singapore; this matches the existing development database host).

## Estimated monthly cost (before any approval)

| Scenario | Components | Estimate (INR per month) |
|---|---|---|
| Evaluation, no real users | Render free backend, Neon free, Vercel Hobby | ₹0 (non-commercial only) |
| Small public beta | Render Starter (≈ check price), Neon Launch, Vercel Pro | roughly ₹2,000–₹4,000 plus usage; confirm Starter price first |
| Production baseline | Backend always-on, Neon Scale, Vercel Pro, object storage, backups | not estimated; depends on confirmed prices and traffic |

Costs here are not a quote. They exclude domain names (not purchased), email delivery, bandwidth overage and taxes.

## Decision needed from you

1. Approve a free evaluation on Render (backend) and Neon (database), with no paid plan.
2. Decide whether NEXORA will be a commercial product. If yes, the website needs Vercel Pro (Hobby cannot be used commercially).
3. Approve a paid tier only after the LAN transfer milestone and a production-readiness review.

## Sources checked

- Render: [pricing](https://render.com/pricing.md), [free tier docs](https://docs.render.com/free), [2026 comparison article](https://render.com/articles/platforms-with-a-real-free-tier-for-developers-in-2026)
- Railway: [plans](https://docs.railway.com/pricing/plans), [FAQs](https://docs.railway.com/pricing/faqs)
- Fly.io: [free plan change](https://fly.io/changelog/introducing-the-free-plan.md), [discontinued plans](https://fly.io/docs/about/discontinued-plans/)
- Neon: [pricing](https://neon.com/pricing), [free plan FAQ](https://neon.com/faqs/free-plan-limits-and-quotas)
- Supabase: [pricing](https://supabase.com/pricing), [project pausing](https://supabase.com/docs/guides/platform/pausing-projects)
- Vercel: [Hobby plan](https://vercel.com/docs/plans/hobby), [fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines)
