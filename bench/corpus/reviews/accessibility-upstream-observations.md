# Reviewed heading and link findings in upstream product screens

This review adds the first verified product-source observations for the heading and link rules in the initial [#529 sample](https://github.com/IbrahimHafez1/loadwise/issues/529). The [earlier interval review](https://github.com/IbrahimHafez1/loadwise/pull/1047) covers the third rule in that sample.

At the [corpus manifest](../manifest.json) revisions, a markup prefilter across the 17 checkouts produced 11 candidate findings. Four were in product screens. The other candidates were in assertions, a captured provider fixture or a training tutorial, which this sample excludes. Loadwise `4100e8f2` reproduced all four selected findings at their default levels with `a11y --engine js --json`, the explicit file list below, and `--loadwise-config` disabling the other accessibility rules. The scan read source without running either application.

| Rule                             | Reviewed true positives | Reviewed false positives | Precision denominator |
| -------------------------------- | ----------------------- | ------------------------ | --------------------- |
| `a11y-heading-level-skipped`     | 3                       | 0                        | 3                     |
| `a11y-link-text-not-descriptive` | 1                       | 0                        | 1                     |

These denominators describe selected findings. The three heading cases are screens in one workflow. The selection favors reported locations, so it provides no estimate of missed findings. The aggregate [scorecard](../scorecard.md) and [saved scores](../scores.json) retain their broader scan scope.

## Formbricks headings

The two-factor setup dialog renders one step at a time. In each selected step, a native `h1` title is immediately followed by a native `h3` containing the step's instructions. The jump is present within each rendered step, independently of the other steps. The instructions can be body text if they introduce no subsection. A genuine subsection should follow the title at level 2. [Modal caller at the corpus pin](https://github.com/formbricks/formbricks/blob/845176cf3e72b68493e03b4350534b52a6defa07/apps/web/modules/ee/two-factor-auth/components/enable-two-factor-modal.tsx#L67-L77)

| Pinned source                                                                                                                                                                                           | Finding ID     | Reviewed heading pair                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------ |
| [`display-backup-codes.tsx:36`](https://github.com/formbricks/formbricks/blob/845176cf3e72b68493e03b4350534b52a6defa07/apps/web/modules/ee/two-factor-auth/components/display-backup-codes.tsx#L33-L39) | `bcd570b19e8b` | Backup codes title at line 33, instructions at line 36 |
| [`enter-code.tsx:57`](https://github.com/formbricks/formbricks/blob/845176cf3e72b68493e03b4350534b52a6defa07/apps/web/modules/ee/two-factor-auth/components/enter-code.tsx#L54-L60)                     | `dd2f491587f0` | Code entry title at line 54, instructions at line 57   |
| [`scan-qr-code.tsx:26`](https://github.com/formbricks/formbricks/blob/845176cf3e72b68493e03b4350534b52a6defa07/apps/web/modules/ee/two-factor-auth/components/scan-qr-code.tsx#L23-L29)                 | `2c32c4f7a37f` | QR-code title at line 23, instructions at line 26      |

## Infisical link

The secret-rotation form renders a warning when automatic rotation is enabled for a single-credential target. The warning contains an intrinsic link to the explanation of how rotation works. Its text is **Read more** and the anchor has no alternative accessible name. The surrounding warning supplies context in the form, while the link name presented on its own omits the destination. The finding `8d4f137cf551` identifies the anchor at line 163. [Form caller at the corpus pin](https://github.com/Infisical/infisical/blob/2fabb64cc788056ec049dfa502feac863d970cf7/frontend/src/components/secret-rotations-v2/forms/SecretRotationV2Form.tsx#L435) · [Link markup](https://github.com/Infisical/infisical/blob/2fabb64cc788056ec049dfa502feac863d970cf7/frontend/src/components/secret-rotations-v2/forms/SecretRotationV2ConfigurationFields.tsx#L155-L171)

## Independent controls

The canonical [workshop fixture](../../recall/cases/accessibility-workshop/registration.html) reported its skipped heading at line 9 and its generic link at line 12. Neither rule reported in the [corrected workshop fixture](../../recall/cases/accessibility-workshop/registration-fixed.html). The fixtures are outside the upstream denominators.
