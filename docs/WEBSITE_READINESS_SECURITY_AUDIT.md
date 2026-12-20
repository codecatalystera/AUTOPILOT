# AUTOPILOT QA — Website Readiness and Security Audit

Audit basis: repository source on `main`, the PR #30 changes, the uploaded five-page Apple App Store rejection checklist, and the two uploaded short website/app checklist videos. This is a source-code review, not a penetration test, legal opinion, or a full browser/device accessibility audit.

## Product scope

AUTOPILOT QA is currently a browser-based software QA workspace. The Apple App Store-specific requirements below are not automatically requirements for this web product. They become relevant only if CODE CATALYST ships a native iOS/iPadOS app or submits a wrapped app to Apple.

## Source-derived checklist and applicability

| Check | Status | Evidence / action |
|---|---|---|
| Page purpose and next-step guidance | Improved in PR #30 | Shared workspace shell now explains purpose, action and expected next step, including developer and admin pages. |
| Responsive/mobile overflow | Manual verification required | The shell has responsive navigation and responsive layouts, but every page still needs checks at narrow phone, tablet and desktop widths. |
| Broken links and buttons | Manual verification required | No full browser crawl or click-through test has been run. Verify all navigation, external links, buttons, logo and contact links. |
| Page title and metadata | Partially present | `frontend/index.html` includes a title, description, Open Graph metadata and viewport. A favicon link was not present in the inspected file. |
| Custom not-found experience | Manual verification required | Production server serves the SPA fallback for unmatched paths. Verify the client displays a helpful not-found screen rather than a blank or misleading page. |
| Placeholder, dummy and unused UI | Manual verification required | Search and inspect all user-facing pages and seeded records. Sample data must be clearly labelled and never presented as verified execution. |
| Image optimization | Manual verification required | No full asset/performance audit was run. Check actual image payloads and avoid loading unnecessary large assets. |
| Success and error feedback | Existing patterns; manual verification required | Several pages have success/error states. Test every form and action for clear loading, success and failure feedback. |
| Keyboard navigation and visible focus | Improved; manual verification required | PR #30 adds a keyboard-focusable Skip to main content link. Complete a keyboard-only pass across every workflow and verify visible focus on all controls. |
| Screen-reader labels and semantics | Partial evidence | Existing code includes ARIA labels and landmarks; PR #30 retains a main landmark and adds a skip link. Run an automated accessibility scan and manual screen-reader review. |
| Colour contrast | One token corrected; manual verification required | The light-theme secondary button foreground was changed to a dark foreground after its white-on-cyan contrast measured about 3.68:1. The replacement measures about 4.85:1. Measure all component states against WCAG targets in the rendered UI. |
| Privacy policy and terms links | Gap | No in-product privacy policy or terms links were found in the inspected frontend entry/settings files. Publish accurate documents and link them in an accessible location. |
| Cookie notice/consent | Conditional / review required | Review all cookies and browser storage. Consent controls are needed where non-essential tracking or cookies require consent; do not add a misleading banner for strictly necessary session cookies. |
| Data minimization and third-party services | Review required | Source integrations include Supabase Auth/Postgres, Google/GitHub OAuth, Groq, Hindsight, Render and Google Fonts. Document data sent to each provider, purpose, retention and configuration. |
| Account and data deletion | Gap | Session deletion and OAuth disconnection exist, but no complete user-account deletion workflow was found. Design a verified deletion flow covering app records, connected OAuth grants, Supabase identity and scoped Hindsight data before promising deletion. |
| User-generated content moderation | Not applicable based on current product | No public posts/comments/chat feed was identified. Private feedback and bug reports are not the same as a public UGC platform. Reassess if public sharing is introduced. |
| Payments, refunds and restore purchases | Not applicable based on current product | No purchase, subscription or paid-feature checkout flow was identified. If monetization is added, define pricing, refunds, cancellation and applicable store-payment rules first. |
| Marketing unsubscribe | Not applicable based on current product | No marketing newsletter or bulk promotional email flow was identified. If one is introduced, include a working unsubscribe mechanism. |
| Child-directed data | Not established | No child-directed feature was identified. Confirm intended audience; do not collect children's data unless the product has an approved legal and consent design. |
| Business/contact details | Gap / owner input required | The interface identifies CODE CATALYST, but no verified legal entity name, support contact or postal address was established in this audit. The team must provide accurate details. |
| Font/image licensing | Review required | Google Fonts are loaded from Google Fonts. Confirm font licence and audit any bundled illustrations, logos and images for usage rights. |
| Claims and testimonials | Manual content review required | No complete marketing-copy review was performed. Remove fake reviews, unsupported security/compliance claims and dark patterns. |

## Security controls observed in source

- Authentication routes enforce verified-email checks for protected account access.
- Session cookies are configured as HttpOnly and Secure, with SameSite=None for the OAuth/session flow.
- Cookie-authenticated mutations use an origin check.
- Login, verification, password reset and AI operations have rate limits.
- AI and Hindsight backend routes require a server-to-server internal API key and compare it using a timing-safe comparison.
- WebSocket connections use an exact origin allowlist, session-cookie/Bearer authentication, payload limits and message/connection rate limits.
- Hindsight workspace routes derive a scoped bank from user and project identifiers and bound user-controlled request sizes.
- Production error responses from the Hindsight backend use safe messages.
- AI prompts explicitly distinguish possible findings from executed tests and treat recalled memory as untrusted reference data.

## Scaling and operational security notes

- Frontend login/AI/WebSocket rate limits and backend Hindsight workspace limits are process-local in-memory controls. They bound abuse within one running instance, but do not provide a shared limit across multiple instances and reset on process restart. Before horizontal scaling or exposing higher-risk endpoints broadly, move these limits to a shared atomic store and test distributed behavior.
- The Test Generator currently returns AI-suggested cases; the UI itself reports that backend test execution is not available. Do not present readiness as a passing test run. Add a sandboxed execution service with strict resource/time/network isolation before executing untrusted submitted code.
- Keep source code, passwords, tokens, cookies and provider keys out of logs. Continue to verify that diagnostic errors returned to the browser are sanitized.

## Security improvements added in PR #30

- Add baseline response headers to frontend and backend: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and `X-Permitted-Cross-Domain-Policies`.
- Add HSTS only when the request is observed over HTTPS in production.
- Add unit tests for the security-header behavior.
- Avoid reflecting query strings in backend 404 responses by returning only the request path.
- Extend simple page guides to admin pages.

### Deliberately not enabled yet

A strict Content Security Policy (CSP) has not been added blindly. AUTOPILOT uses OAuth, Supabase, external fonts, audio transcription and WebSockets; the exact production origins and inline resource requirements must be inventoried and tested before enforcing CSP. A broken policy could disable sign-in or core QA workflows. Add CSP in report-only mode first, inspect violations, then enforce a minimal allowlist.

## Required follow-up before calling the site production-ready

1. Provide the real support email, legal entity/contact details, privacy contact and policy owner.
2. Design and test account deletion across the app database, Supabase Auth, OAuth grants and Hindsight workspace data.
3. Publish accurate Privacy and Terms pages based on actual data flows and provider retention settings. Do not claim deletion or retention behavior until verified.
4. Run a full link/button crawl and verify the 404 page.
5. Test every page at phone, tablet and desktop widths; specifically check horizontal overflow.
6. Run keyboard-only and screen-reader checks; measure WCAG contrast and run an automated accessibility scanner.
7. Review all visible claims, seeded/sample data, testimonials, third-party integrations and asset licences.
8. Run dependency/security scanning, inspect production security headers, and perform an authorized security test of authentication, authorization, CSRF, rate limits, API input validation and tenant isolation.
9. If an iOS/iPadOS app is ever submitted, separately assess all 12 Apple App Store checklist items, including demo reviewer access, iPad layout, screenshots, account deletion and any payment rules.

## Important limitations

- A passing CI build is not a penetration test.
- AI-generated test cases are not executed tests.
- A successful health endpoint is not proof that login, generation, execution, bug reporting and memory workflows all work end-to-end.
- No live authenticated browser test, full link crawl, accessibility audit, mobile device matrix, dependency audit or external penetration test was performed as part of this source review.
