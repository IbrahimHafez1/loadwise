# First-hop origins and redirect destinations

The [#490](https://github.com/IbrahimHafez1/loadwise/issues/490) replay compared both security rules at all 23 labeled locations and rule pairs in the pinned manifests for cal.com, Documenso, Juice Shop, NodeGoat and Novu. Each labeled file was parsed offline as a TypeScript program with import resolution disabled. This measures file-local evidence. The issue's historical scores describe a different scan.

| Default findings on labeled locations          | Before | After |
| ---------------------------------------------- | -----: | ----: |
| `ssrf-request-url`, labeled true positive      |      4 |     4 |
| `ssrf-request-url`, labeled false positive     |      4 |     2 |
| `ssrf-redirect-bypass`, labeled true positive  |      5 |     5 |
| `ssrf-redirect-bypass`, labeled false positive |      3 |     3 |

Two cal.com first-hop findings cleared at `packages/app-store/zoho-bigin/api/callback.ts:71` and `packages/app-store/zohocrm/api/callback.ts:66`. Both checked the same origin against a finite list of canonical HTTPS origins and used a literal path. Both retained their independent default redirect findings.

Basecamp's encoded request also contains a callback destination derived from deployment configuration, so its redirect finding stayed at default. Zoom's unencoded query retained its default redirect finding. The Documenso proxy and Novu download helper remained outside the new first-hop proof. The Intercom redirect label was already quiet in the file-local scan. All other labeled outcomes were unchanged.

Neutral source controls separately check encoded query fields, unencoded values, independently variable callback destinations, and a guard checking a different input. An encoded data field at a fixed endpoint can receive a contextual redirect finding. A separately authorized first hop leaves the redirect check active.
