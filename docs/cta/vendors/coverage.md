# Vendor management: what is built, against the backlog

The backlog has 144 requirements. **54 are built, 38 partly, 52 not built.** "Built" means that the rule works and its acceptance check holds in the way the last column says. The proof column names the test file in `src/vendors/__tests__/` whose test carries the ID; a built row with no name there is covered by the screens or by a test without the ID.

## Organization & access

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| ORG-01 | Customer isolation | Not built | One company in one CRM workspace. Twenty already keeps workspaces apart |  |
| ORG-02 | Identity and roles | Partly | Twenty's own login and members. Multifactor login and guest members are Twenty settings, not checked here |  |
| ORG-03 | Business structure | Partly | Buying entity and delivery site are kept on every approval and order. There is no register of sites and cost centres with dates |  |
| ORG-04 | Conflicting roles | Built | The person who asked can never approve; bank changes need two finance people | approval |
| ORG-05 | Scoped access | Partly | Every step checks the role on the server. Fields inside a record are not hidden by role | approval |
| ORG-06 | Directory provisioning | Not built | Members are managed in Twenty |  |
| ORG-07 | Delegation | Not built | Add a stand-in to the role in the settings and take them out again |  |
| ORG-08 | Localization | Partly | India time and rupee formats. English only |  |

## Supplier records

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| SUP-01 | Legal identity | Built | GSTIN check digit, PAN, FSSAI and Udyam formats, and the source of the check | approval |
| SUP-02 | Duplicate review | Built | The same number stops a second vendor; a similar name only warns | approval |
| SUP-03 | Engagement scope | Built | One approval covers one vendor, product, site, amount and period | approval |
| SUP-04 | Locations and contacts | Partly | Factories and stores are kept apart from the payee. Contacts are the people on the company |  |
| SUP-05 | External identifiers | Built | Codes from other systems, each held by one vendor | approval |
| SUP-06 | Corporate structure | Partly | The CRM's company groups, with loops refused. Owners are not recorded |  |
| SUP-07 | Merge and split | Partly | The CRM merges companies. A vendor file cannot be merged or split |  |
| SUP-08 | Supplier segmentation | Built | Type, category, capacity, approved and preferred are separate |  |

## Request & portal

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| INT-01 | Guided intake | Partly | A form with purpose, category, amount and alternatives. Questions do not change with the answers |  |
| INT-02 | Request routing | Built | A new scope always needs its own approval | approval |
| INT-03 | Invitation | Not built | No outside login |  |
| INT-04 | Adaptive forms | Not built | No outside login. Staff enter what a vendor sends |  |
| INT-05 | Corrections | Partly | The approver sends a request back with a reason. No vendor-side correction |  |
| INT-06 | Task inbox | Built | The To do list and the next step on each record, with what is missing | desk |
| INT-07 | Team assignment | Not built | No outside login |  |
| INT-08 | Case messages | Not built | No outside login. Notes on a record stay inside the CRM |  |

## Evidence & qualification

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| EVD-01 | Safe uploads | Partly | Files go through Twenty's upload. No virus scan or quarantine |  |
| EVD-02 | Evidence verification | Built | A document counts only after someone else confirmed it with the issuer | approval |
| EVD-03 | Evidence reuse | Built | A document for one factory does not cover another | approval |
| EVD-04 | Expiry control | Built | Dates are checked again at every order, not only by the daily run | approval |
| EVD-05 | Revocation | Built | Withdrawing a document stops the approvals that relied on it | approval |
| EVD-06 | Campaigns | Not built | Questionnaires to many vendors are not sent |  |
| EVD-07 | Insurance conditions | Partly | Any document can be required and dated. Insurance limits are not compared |  |
| EVD-08 | Control library | Partly | The policy lists what is required for each category. No separate control library |  |

## Risk & oversight

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| RSK-01 | Inherent risk | Built | Four questions. An unknown answer leaves the vendor unrated, never low | approval |
| RSK-02 | Risk decision | Partly | Tier, note and approval period. No separate remaining-risk score |  |
| RSK-03 | Manual checks | Built | An outside check is recorded with its source, date and outcome | approval |
| RSK-04 | Findings | Built | A major or critical issue blocks approvals and orders until a second person closes it |  |
| RSK-05 | Continuous monitoring | Not built | No outside data feeds |  |
| RSK-06 | Concentration | Partly | The overview lists products with one approved vendor. Subcontractors are not mapped |  |
| RSK-07 | Resilience plans | Not built | Not built |  |
| RSK-08 | Sustainability and ethics | Not built | Declarations can be stored as documents, nothing more |  |

## Policy & approval

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| POL-01 | Rule versions | Built | Published policy versions stay as they were, and each decision names its version | approval |
| POL-02 | Approval sequence | Partly | One approver decides after the quality and document checks. No parallel reviewers |  |
| POL-03 | Rework and rejection | Built | A changed scope loses its approval and goes back for review | approval |
| POL-04 | Suspend and resume | Built | Suspending stops orders; only a fresh review starts them again | approval |
| POL-05 | Deadlines | Partly | Decide-by dates, late marks and the daily digest. No separate reminder per person |  |
| POL-06 | Policy simulation | Built | A draft policy shows which decisions would change before it is published | approval |
| POL-07 | Bounded exceptions | Built | A waiver has a reason, controls, an end date and a second person. Some checks can never be waived | approval |
| POL-08 | Conflict declarations | Not built | Not built |  |

## Sourcing & awards

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| SRC-01 | Supplier discovery | Built | Who can supply: usable vendors first, the others with the reason | desk |
| SRC-02 | Request for bids | Built | Quantity, weights, questions and a closing time. The wording is prepared; a person sends it | buying |
| SRC-03 | Sealed responses | Partly | Late quotes are set aside and every revision is kept. Staff enter the quotes, so they are not sealed | buying |
| SRC-04 | Offer normalization | Built | Freight and other charges added, in rupees at a dated rate. No rate, no comparison | buying |
| SRC-05 | Weighted evaluation | Built | Weights are fixed at opening, and nobody is recommended while a score is missing | buying |
| SRC-06 | Split award | Built | Split awards within the quantity asked, the approval and the vendor's capacity | buying |
| SRC-07 | Negotiation rounds | Built | A new round keeps the earlier offers | buying |
| SRC-08 | Award handoff | Built | One order per award, even if pressed twice. Letters to the others are not written | buying |

## Contracts & renewals

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| CTR-01 | Agreement register | Built | Only a signed agreement covers orders. Editing it afterwards undoes that | money |
| CTR-02 | Renewal calendar | Built | Warnings run from the last day for notice | money |
| CTR-03 | Renew or exit | Built | Renew, renegotiate or leave. Deciding is not the same as giving notice | money |
| CTR-04 | Clause templates | Not built | No clause templates |  |
| CTR-05 | Negotiation | Not built | No redlining |  |
| CTR-06 | Electronic signature | Not built | No e-signature. The signed copy is named on the record |  |
| CTR-07 | Obligation tracking | Not built | Not built |  |
| CTR-08 | Amendment chain | Partly | An extension keeps the earlier terms. No chain of master and sub-agreements |  |

## Finance & payees

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| FIN-01 | Payee boundary | Built | Only the bank name and last four digits. Full numbers are refused | money |
| FIN-02 | Bank change | Built | Payments stop at once; a call to a contact known before, then two finance approvals | desk, money |
| FIN-03 | Tax records | Partly | A tax document with an end date, and a warning on the bill. No withholding tax |  |
| FIN-04 | Payment status | Partly | Payments are entered by hand with a reference. No link to Tally or the bank |  |
| FIN-05 | Invoice duplicate check | Built | The same number written two ways is caught, per vendor, entity, year and kind | money |
| FIN-06 | Three-way match | Built | Pays for accepted goods at the ordered price; the rest is held with the reason | money |
| FIN-07 | Disputes and credits | Built | Disputes, and credit notes against the first bill. A credit larger than the bill is held | money |
| FIN-08 | Electronic invoices | Not built | No e-invoicing |  |

## Buying & orders

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| BUY-01 | Order eligibility | Built | Vendor, product, site, amount and dates checked when raised and when approved | buying |
| BUY-02 | Order visibility | Not built | Orders are raised here, not read from an accounting system |  |
| BUY-03 | Catalogs | Not built | No catalogue |  |
| BUY-04 | Budget control | Not built | No budgets. The limit is on the approval and the agreement |  |
| BUY-05 | Order changes | Built | A changed order needs approval again and shows its earlier terms | buying |
| BUY-06 | Receipt and return | Built | Part deliveries, lots, rejected goods and returns | buying |
| BUY-07 | Blanket orders | Built | Orders draw on an agreement up to its ceiling, also when two are raised at once | buying |
| BUY-08 | Service acceptance | Not built | Services are not accepted by milestone |  |

## External workforce

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| WRK-01 | Labor requisition | Not built | Not in scope: CTA buys goods |  |
| WRK-02 | Candidate submission | Not built | Not in scope: CTA buys goods |  |
| WRK-03 | Selection and offer | Not built | Not in scope: CTA buys goods |  |
| WRK-04 | Assignment | Not built | Not in scope: CTA buys goods |  |
| WRK-05 | Rate cards | Not built | Not in scope: CTA buys goods |  |
| WRK-06 | Time and expenses | Not built | Not in scope: CTA buys goods |  |
| WRK-07 | Tenure and extension | Not built | Not in scope: CTA buys goods |  |
| WRK-08 | Service projects | Not built | Not in scope: CTA buys goods |  |

## Site & field work

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| SIT-01 | Contractor qualification | Not built | Not in scope: CTA buys goods |  |
| SIT-02 | Worker credentials | Not built | Not in scope: CTA buys goods |  |
| SIT-03 | Visitor check-in | Not built | Not in scope: CTA buys goods |  |
| SIT-04 | Work permits | Not built | Not in scope: CTA buys goods |  |
| SIT-05 | Dispatch | Not built | Not in scope: CTA buys goods |  |
| SIT-06 | Work order cap | Not built | Not in scope: CTA buys goods |  |
| SIT-07 | Mobile completion | Not built | Not in scope: CTA buys goods |  |
| SIT-08 | Incident handling | Not built | Not in scope: CTA buys goods |  |

## Quality & supply chain

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| QLT-01 | Item qualification | Partly | Product, vendor site and specification version. A new version does not reopen old approvals | buying |
| QLT-02 | Incoming inspection | Built | Goods wait in quarantine until every required test has passed | buying |
| QLT-03 | Nonconformity | Built | Issues name the lot, quantity and severity. Rejected goods cannot be used |  |
| QLT-04 | Corrective action | Built | What was done at once, the cause, the fix, and a check that it worked | buying |
| QLT-05 | Supplier audits | Not built | Audits can be stored as documents. No audit plan |  |
| QLT-06 | Change notification | Not built | Not built. A change is entered as an issue or a new approval |  |
| QLT-07 | Traceability | Built | From a lot to batches and customers, and back | buying |
| QLT-08 | Material declarations | Not built | Not built |  |

## Performance & value

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| PER-01 | Metric definitions | Partly | Five measures with fixed definitions. Targets per vendor are not set |  |
| PER-02 | Scorecards | Built | No total when too little is known | money |
| PER-03 | Service levels | Not built | Vendor response times are not measured |  |
| PER-04 | Business reviews | Partly | The scorecard, open issues and history are on one page. No review pack |  |
| PER-05 | Score disputes | Built | A corrected value keeps the original and the grounds | money |
| PER-06 | Improvement plans | Built | One open plan per measure, and repeated misses are raised | money |
| PER-07 | Spend and savings | Partly | Spend by vendor and currency. Savings are not measured |  |
| PER-08 | Software licenses | Not built | Not in scope |  |

## Exit & retention

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| EXT-01 | Exit plan | Built | Reason, last day, replacement and six steps | approval |
| EXT-02 | Access removal | Partly | A step with proof. It does not switch off outside accounts itself |  |
| EXT-03 | Asset and data return | Partly | A step with proof |  |
| EXT-04 | Financial close | Built | Orders and bills must be settled before the step can be ticked. A held vendor can still be paid what is owed | approval, money |
| EXT-05 | Retention schedule | Partly | A legal hold is recorded. It does not stop a Twenty administrator from deleting |  |
| EXT-06 | Closure | Built | Closes only when every step is settled, and never opens again | approval |
| EXT-07 | Transition rehearsal | Not built | Not built |  |
| EXT-08 | Re-entry | Built | A returning vendor starts a new approval linked to the old one | approval |

## Integrations & operations

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| OPS-01 | Command integrity | Built | Request key, content check and version on every step | approval |
| OPS-02 | Event delivery | Partly | The record holds its own history entry and the daily check fills in lost rows. No event bus |  |
| OPS-03 | Data import | Built | Trial run, lines set aside with a reason, counts that add up, and a safe second run | import |
| OPS-04 | Reconciliation | Not built | No downstream system to compare with yet |  |
| OPS-05 | Recovery | Partly | The CRM's own backup and restore scripts cover these records. No drill for vendors alone |  |
| OPS-06 | Observability | Partly | A health check and the daily counts of late work. No alerts |  |
| OPS-07 | Connector framework | Not built | Not built |  |
| OPS-08 | Partner webhooks | Not built | The CRM's signed webhooks exist; vendor steps are not sent through them |  |

## Reporting & assurance

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| GOV-01 | Decision history | Built | Who, when, why, before, after, policy version and evidence for every step |  |
| GOV-02 | Audit protection | Partly | Each history row carries a fingerprint and the digest reports an edited one. No copy outside the CRM | desk |
| GOV-03 | Operational dashboard | Partly | Counts, one-vendor products, spend, and what ends in three months. A count does not open its list |  |
| GOV-04 | Scoped exports | Partly | Exports for signed-in people, with formulas made harmless. No expiring links: nothing is stored | desk |
| GOV-05 | Accessible experience | Partly | Labels, keyboard and status messages. No full accessibility test |  |
| GOV-06 | Privacy requests | Partly | The CRM's erasure guide covers people. Vendor names in the history stay |  |
| GOV-07 | Portfolio reporting | Built | Risk, one-vendor products and endings by month. Currencies stay apart | desk |
| GOV-08 | Audit package | Partly | The history of one vendor as a sheet with fingerprints. Files are not bundled | desk |

## Assisted workflows

| ID | Requirement | State | How it works here | Proof |
|---|---|---|---|---|
| AID-01 | Document extraction | Not built | Left out on purpose: the rules come first |  |
| AID-02 | Answer drafting | Not built | Left out on purpose: the rules come first |  |
| AID-03 | Search assistance | Partly | Plain questions in the command panel are answered from the records, by rules and not by AI |  |
| AID-04 | Clause comparison | Not built | Left out on purpose: the rules come first |  |
| AID-05 | Alert triage | Not built | Left out on purpose: the rules come first |  |
| AID-06 | Entity suggestions | Partly | Likely duplicates are suggested by rule and never merged |  |
| AID-07 | Model evaluation | Not built | Left out on purpose: the rules come first |  |
| AID-08 | AI controls | Not built | Left out on purpose: the rules come first |  |
