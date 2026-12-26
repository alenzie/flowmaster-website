# FlowMaster Website

Public marketing and distribution site for [FlowMaster](https://flowmaster.live) — an OBS recording automation tool built by Alenzie. Handles feature showcase, account and release email preferences, beta invite validation, scout ambassador signups, and static Premium return pages.

Built with **Astro 5** + **Tailwind CSS v4**, deployed to **Vercel**, which builds `main`.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Astro 5 (static pages; the pack hub pages render on the server) |
| Styling | Tailwind CSS v4 |
| Backend / DB | fm-api on Railway (server code in `flowmastersuite`) |
| Payments | Stripe portal sign-in link; static Premium return pages |
| Deployment | Vercel |
| CI/CD | Vercel Git integration on `main` |

---

## Related Repos

This repo is the **frontend only**. The backend lives separately:

- **`flowmaster-site`** (this repo) — Astro marketing site
- **`flowmastersuite`** — fm-api online service + React 19 admin UI

If you're making changes that touch API calls (accounts, preferences, invites), you likely need both repos.

---

## Account sign in

The account and email preferences pages use WorkOS AuthKit sign-in through `src/lib/account.ts`. Passwords are handled by the sign-in provider. API settings are public values in `src/data/backend.json`; `PLACEHOLDER_` strings keep unavailable services disabled until live values are set. The earlier setup is preserved in [Google sign-in history](docs/GOOGLE_SIGN_IN.md).

## Getting Started

### Prerequisites

- Node.js 20+
- npm

### Setup

```sh
# Install dependencies
npm install

# Set public API and sign-in values in src/data/backend.json when available

# Start the local dev server at http://localhost:4321
npm run dev
```

### All Commands

| Command | Action |
|---|---|
| `npm run dev` | Start dev server at `localhost:4321` |
| `npm run build` | Build production site to `./.vercel/output/` |
| `npm run preview` | Preview production build locally |
| `npm run astro check` | Run TypeScript + Astro diagnostics |

---

## Environment Variables

The API and sign-in code reads public configuration from `src/data/backend.json`, through `src/lib/backend.ts`. It holds the API origin, publishable key, WorkOS client ID and auth domain, Stripe portal login URL and email readiness. Missing live values stay as `PLACEHOLDER_` strings. These values are public build inputs, not secrets; the account integration does not read `.env`.

---

## Project Structure

```
flowmaster-site/
├── .github/
│   └── workflows/
│       └── deploy.yml          # Manual GitHub Pages fallback (static builds only)
├── public/
│   ├── CNAME                   # Custom domain: flowmaster.live
│   ├── favicon.ico / favicon.svg
│   ├── og-image.png            # Social share image
│   └── docs/                   # Public documentation assets
├── src/
│   ├── layouts/
│   │   └── BaseLayout.astro    # Shared HTML shell, meta tags, OG
│   ├── pages/                  # One file = one route
│   │   ├── index.astro         # Home
│   │   ├── about.astro         # About Alenzie / FlowMaster
│   │   ├── features.astro      # Feature showcase
│   │   ├── pricing.astro       # Tiered license pricing
│   │   ├── future.astro        # Product roadmap
│   │   ├── download.astro      # Download page (Windows + coming soon)
│   │   ├── purchase-success.astro  # Purchase availability notice
│   │   ├── 404.astro           # Custom 404
│   │   ├── invite/             # /invite — beta invite validation
│   │   ├── scout/              # /scout — ambassador signup flow
│   │   └── docs/               # /docs — documentation
│   ├── components/
│   │   ├── Hero.astro
│   │   ├── Header.astro
│   │   ├── Footer.astro
│   │   ├── Button.astro
│   │   ├── LiveStats.astro     # Unused; optional public stats every 60s
│   │   ├── TierSelector.astro  # Unused static pricing carousel
│   │   ├── AnimatedLogo.astro  # Canvas-based logo animation
│   │   ├── ThreeStepAnimation.astro
│   │   ├── ConfettiBackground.astro
│   │   └── animations/         # Per-step animation subcomponents
│   ├── scripts/
│   │   └── logo-parallax.js
│   ├── styles/
│   │   └── global.css
│   └── types/
│       └── stripe.ts           # Stripe type definitions
├── astro.config.mjs
├── tsconfig.json
├── package.json
└── .env.example
```

---

## Pages / Routes

| Route | Purpose |
|---|---|
| `/` | Home — hero, how-it-works, features teaser, CTA |
| `/about` | Company story and mission |
| `/features` | Full feature breakdown with animations |
| `/pricing` | Static pricing information |
| `/future` | Product roadmap — 4 phases |
| `/download` | Platform download cards + attribution modal |
| `/purchase-success` | Purchase availability notice |
| `/account` | WorkOS sign-in, account identity and release email preferences |
| `/email-preferences` | Signed-in preferences or explicit token unsubscribe |
| `/premium/success` | Static payment return instructions |
| `/premium/cancel` | Static cancellation return notice |
| `/premium/manage` | Stripe portal sign-in link when configured |
| `/invite` | Beta invite key validation and download unlock |
| `/scout` | Scout ambassador program signup flow |
| `/docs` | Product documentation |
| `/404` | Custom not-found page |

---

## Backend / API Integration

The site calls **fm-api** at the `apiUrl` in `src/data/backend.json` (the Railway address until `api.flowmaster.live` exists); server code lives in `flowmastersuite`. Requests send the public `apikey`; signed-in account requests also send the WorkOS bearer token.

| Route | When | Purpose |
|---|---|---|
| `account-identity` | After sign-in or session restoration | GET reads identity; POST provisions after sign-in or a not-provisioned response |
| `account-email-preferences` | Signed-in preference actions or explicit token unsubscribe | Read/save release preferences; token unsubscribe sends no bearer |
| `validate-invite-link` | Invite page load with a code | Validate beta invite |
| `get-public-stats` | Only in unused `LiveStats` component, every 60s when configured | Nullable public statistics |

`LiveStats` and `TierSelector` are not rendered by any page. The static tier cards make no network calls. Premium return pages do not read query strings or call APIs; manage links to the configured Stripe portal without opening a new tab. They are noindex and do not infer account status.

Run `node scripts/verify-website-pack.mjs` for two isolated builds and intercepted browser checks. Optional `PLAYWRIGHT_MODULE`, `CHROMIUM_PATH` and `OUT_DIR` select the browser and evidence location; no live service is contacted.

---

## Deployment

Vercel builds and deploys every push to `main`. The site is served at [flowmaster.live](https://flowmaster.live) once its DNS points at Vercel.

The last GitHub Pages deployment stays in place, so pointing DNS back at GitHub restores the old static site. `.github/workflows/deploy.yml` no longer runs on push, and it refuses a build that has no `dist/index.html`.

The desktop app's update feed is a GitHub release asset in this repository, not a page of this site. Hosting and DNS changes do not affect it.

---

## License Types

Current license tiers recognized by the system: `trial | beta | scout | supporter | pro | pioneer | early_adopter | believer | standard`

## Transactional emails

See [TRANSACTIONAL_EMAILS.md](TRANSACTIONAL_EMAILS.md) for approved designs, sender identity and live account-email setup status.
