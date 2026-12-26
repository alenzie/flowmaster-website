# Pack hub maintainer handoff

Implemented: hub routes ship dark; public pages use SSR and browser shells check
the same readiness gate. Closed SSR pages return 503 and no-store, with no working
form. No hub navigation link appears on non-hub pages. Static policy pages stay readable,
indexable and visibly marked "Draft — not yet in effect." even while the hub is closed.
The API opens the hub; there is no website switch to open it early.

Approved release order (flowmastersuite docs/build/PACK-HUB/WEBSITE_SPEC.md §1; owner work still outstanding):
1. FLOWMASTER-RAILWAY-3 cutover: api.flowmaster.live must serve fm-api.
2. OWNER-WEBSITE-WORKOS-RELEASE (TASKS.md:44): release backend configuration,
   AuthKit sessions and /account before merging hub pages to production.
3. OWNER-PACK-HUB-VERCEL-PROJECT: move the site to Vercel for SSR and preserve
   the updater feed's current URL.
4. OWNER-PACK-HUB-DMCA-AGENT: register the designated agent and fill its details.
5. OWNER-PACK-HUB-UGC-TERMS: finalize rules, takedown and privacy wording.
6. OWNER-PACK-HUB-CRON-ARM: arm fm-jobs hourly cleanup.
7. OWNER-PACK-HUB-BUCKET: provision the bucket and set the five FM_PACK_HUB_S3_*
   API values LAST; setting these values opens the hub on the server.

Build guard: src/lib/hub/policy.ts bundles src/data/pack-hub-policy.json.
Missing, blank or {{OWNER: ...}} agent fields force a ready/read-only API state
to policy_incomplete (closed). Fill every dmcaAgent field (name, postalAddress,
email, phone, registrationNumber, registrationDate) and rebuild to clear this
guard; API readiness is still required. The takedown page hides an incomplete
agent block. A dark build succeeds and reports that the policy guard is closed.

Owner configuration in src/data/backend.json: publishableKey and workosClientId are
the production values. apiUrl is the Railway address; change it when api.flowmaster.live
exists. workosAuthDomain is api.workos.com, the WorkOS default, because no custom
Authentication API domain has been set up: a browser that blocks third-party cookies
signs the person out on reload. Replace it when that domain exists. stripePortalLoginUrl
is still a placeholder. workosAuthDomain also supplies the AuthKit origin in the hub CSP. Update policyDates.*.updated and policyDates.*.version in
src/data/pack-hub-policy.json when approving policies; rulesVersion is the rules
acceptance version and should match policyDates.rules.version.

npm run build runs scripts/check-pack-hub-contract.mjs through prebuild.
It checks the vendored contract SHA-256 against the spec pin and fails on mismatch;
update the pin only with the corresponding contract review. It also reports the
policy guard. HUB_API.md §3.1 returns games as a bare GameCard[], not a page envelope.

The Vercel adapter changes deployable output from dist/ to .vercel/output.
The GitHub Pages workflow is manual only and refuses this build;
the site moves to Vercel under OWNER-PACK-HUB-VERCEL-PROJECT.
vercel.json sets no-store/noindex for age/submit/mine and security headers for
/packs/(.*). SSR routes own their cache headers; HubLayout owns the CSP.

Verification: node scripts/verify-pack-hub.mjs and (after building)
node scripts/verify-pack-hub-ssr.mjs use mocked responses with no network calls.
They cover contract boundaries and built SSR behavior; they do not verify a live
account, API, bucket, owner policy approval or deployment. Record live release
evidence from spec §10 separately; any unrun step remains NOT VERIFIED.

Local validation (2026-12-25): npm run build, both mocked verify scripts and
generated-policy/Vercel-header checks passed. Astro check failed with 236 errors,
including existing archived/reference files, Vite plugin types and
src/components/home/MarkWindow.astro; those unrelated files were left unchanged.
