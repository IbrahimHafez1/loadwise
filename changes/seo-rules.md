---
section: Added
---

- Performance rule `next-sitewide-noindex` flags a Next.js root layout, `_app` or `_document` that marks every route noindex with no condition, so a staging robots setting cannot silently deindex production. Contextual. No fix: a human decides.
- Performance rule `next-missing-route-metadata` flags an App Router page when neither it nor any layout above it sets a metadata title or description, so routes are not served without a `<title>`. No fix: a human decides.
- Performance rule `next-client-fetched-page-content` flags a public Next.js page that fetches the content it renders inside `useEffect`, so the server HTML that crawlers read is not empty. Contextual. No fix: a human decides.
- Performance rule `frontend-navigation-without-link` flags an `onClick` that only navigates to an internal path, so links stay crawlable and open in a new tab. No fix: a human decides.
- `next-sitewide-noindex` compares whole robots directives, so `max-image-preview:none` is not read as `none`.
- `next-missing-route-metadata` skips redirect-only pages, pages marked noindex and signed-in or transactional routes, and tells a `'use client'` page to set metadata in a layout.
- `next-client-fetched-page-content` counts only state set from a GET fetch's response (its `.then` chain or after its `await`), not error messages or credential state such as an HMAC session.
- `frontend-navigation-without-link` skips `/api/` targets and reports signed-in targets such as `/account`, and navigation inside a dashboard or admin package, only with `--include-contextual`.
