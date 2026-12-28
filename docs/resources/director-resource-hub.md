# Director resource hub

The public resource hub at `/resources` links to three concise, record-free kits and the existing shift handoff checklist. Each new kit has a canonical indexable article, a printable worksheet, a direct US Letter PDF download and optional exact existing demo visuals plus the isolated fictional role chooser. The teacher and Texas inspection sheets are one page each; the daily binder has two sheets. No signup, form submission or account/session data is needed. Printed copies include the canonical source and fictional practice URL. PDF files are intentionally excluded from the HTML-only public search allowlist and sitemap to avoid competing with the article pages.

## Content review

- Operational and onboarding materials complement each center’s policies; they are not regulatory records, a compliance guarantee, or required training certification.
- Texas inspection self-check is scoped to licensed centers under Chapter 746. See official Texas HHSC standards/index, inspection handbook and agency news references in the article. Review current sources whenever rules or forms change. Keep actual records separate from these blank worksheets. Last sources checked December 28, 2026.
- Room coverage is a production-only manual observation workspace, not verified live ratio or licensed capacity evidence. Do not suggest it is available in the hands-on public practice demo.
- The existing daily and attendance/meals visual anchors and illustrated handoff target use fictional records. Their separate private practice workspace requires no signup. The resource pages must never collect real child or staff information.

## Refresh the printable/downloadable copies

After revising a kit, run the normal synthetic production build (`NEXT_PUBLIC_SUPABASE_URL=https://workflow-test.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=synthetic-anon-key SUPABASE_SERVICE_ROLE_KEY=synthetic-service-key npx next build --webpack`) and start it on loopback port 3047. Run `node scripts/generate-director-resources-pdfs.cjs` with the repository's pinned Playwright Chromium installed. Review every rendered US Letter PDF page (including blank writing spaces and source/demo links), commit the resulting PDFs, and rerun the resource browser/HTTP and required CI checks. Do not generate from a signed-in or customer environment. The additional public routes are exact entries, not a wildcard session or search exemption.
