# Group buyers, buying roles, account health and tags

**Groups.** A buyer group is a parent company with plants or subsidiaries under it. Put a company under its parent with `POST /s/companies/parent` (`companyId`, `parentCompanyId`; `null` takes it out). The route refuses a company as its own parent, a loop (A under B when B is already under A, at any depth) and a group deeper than four levels (for example group, region, subsidiary, plant), each with a plain reason, and then fills **Group** with the top company's name on every member. The **Parent company** field can also be edited on the record page; that edit is not checked, so the daily health run looks for loops and over-deep groups and the daily digest lists them under "Company groups to fix".

`POST /s/companies/group-rollup` with `companyId` adds up the company and everything under it: open pipeline value (open deals at the rates in `CTA_FX_RATES_TO_INR`), won value in the last 12 months (deals won with Closed at, or Close date, in the twelve months up to now), open enquiries (New, Qualified or Quoted) and how many members are at risk, with a line per member. Deals without an amount or a rate are counted as unvalued, not guessed.

**Buying roles.** A deal can name who does what: Decision maker, Technical or QA (approves the COA), Procurement (signs the PO), Finance, User, Influencer or Other. `POST /s/opportunities/buying-roles` with `opportunityId`, `personId` and `role` adds one (sending it twice records it once); add `remove: true` to take it off; send only `opportunityId` to list the deal's committee. The answer names the COA approvers, the PO signers (procurement, or the decision maker when no one in procurement is named) and which of Decision maker, Technical or QA and Procurement are still missing. One person can hold a different role on each deal.

**Account health.** Each company gets a score from 0 to 100 from these signals (weights in `src/domain/account-health.ts`, rules version `health-2026-12-17`):

| Signal | Weight | How it reads |
| --- | --- | --- |
| Last interaction | 30 | Days since the last activity, enquiry or sent quotation: full marks up to 14 days, none from 90 days, a straight line between; nothing on record scores 0 |
| Service cases | 25 | Starts at 1; each open case takes 0.2 and each open case past its SLA a further 0.3 |
| Quotation win rate | 20 | Won ÷ (won + lost) of quotations decided in the last 12 months; left out until two are decided |
| Overdue follow-ups | 15 | Starts at 1; each quotation still Sent more than 7 days after sending takes 0.5 |
| Reorder due | 10 | Open reorder deals: 1 when none is due within 14 days, 0.5 when one is, 0 when one is past its date; left out when there is none |

Score = 100 × (sum of weight × reading) ÷ (sum of the weights that apply), rounded. Bands: **Healthy** 70 and up, **Watch** 40 to 69, **At risk** below 40. Example: last touch 16 days ago, one open case past SLA, 2 of 3 quotations won, one overdue follow-up and a reorder due next week give 29.2 + 12.5 + 13.3 + 7.5 + 5 = 68, Watch.

The score is worked out every day at 07:45 IST and on demand with `POST /s/companies/health` (add `companyId` for one company). Each company stores the score, the band, every signal's reading and points (**Health signals**) and **Health computed at**; a score older than 36 hours is stale. When the band moves, **Previous health** and **Health changed at** record it, and the 08:15 daily digest lists the companies that fell into At risk in the last day with their two weakest signals. A company's first score never counts as a fall.

**Tags and views.** **Tags** on a company takes any of Key account, Nutraceutical, Pharma, Food and beverage, Cosmetics, Ayurveda, Distributor or trader, Export buyer, Domestic buyer and Samples only so far. Two company views come with the app: **At-risk accounts** (weakest first, with when each score was computed) and **Group buyers** (every company in a group, sorted by group).
