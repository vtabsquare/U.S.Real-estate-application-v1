# Feature Flags & Unresolved Discovery Items

Per Section 2.4 and Section 20 of the Master Development Blueprint, the following capabilities **MUST remain disabled** until written business and U.S. legal/regulatory sign-offs are obtained:

| Flag | Default | Blocked By |
| --- | --- | --- |
| `FEATURE_PAYMENTS_ENABLED` | `false` | Legal funds-flow approval & provider selection |
| `FEATURE_ESCROW_ENABLED` | `false` | Escrow/title licensing & custody determination |
| `FEATURE_PROFIT_SHARING_ENABLED` | `false` | Securities/investment-contract legal review |
| `FEATURE_AUCTIONS_ENABLED` | `false` | Approved auction rules, reserve & tie-breaking policy |

Do **not** hard-code 10% advances, 25%/75% profit splits, or guaranteed monthly returns anywhere in the codebase.
