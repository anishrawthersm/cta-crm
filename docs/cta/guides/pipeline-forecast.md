# Deals: stages, close reasons, forecast and quotas

A deal (Twenty's opportunity) moves through New, Screening, Meeting and Proposal, and closes as won (Customer) or lost. Moves go through `POST /s/opportunities/transition` with `recordId`, `toStage`, `expectedVersion` and, where needed, `fields` and `reason`. Every move is recorded in stage history with the rules version.

What a deal needs before it moves:

- Screening or Meeting: a company.
- Proposal: a company, an amount and a quotation on one of the deal's enquiries.
- Won (`CUSTOMER`): an amount and a close reason: Price, Quality or COA, Lead time, Minimum order quantity or Other.
- Lost (`LOST`): a close reason, which may also be Competitor or Buyer went quiet.
- Other always needs a close note. Reopening a won or lost deal needs a reason and clears the close.

Twenty's stage list has no Lost option, so a lost deal keeps its last stage and shows **Outcome: Lost**. Closing records **Closed at**, which decides the month a win counts toward.

**Forecast category.** Each open deal is PIPELINE (New to Meeting) or BEST_CASE (Proposal) unless its owner overrides it with `POST /s/opportunities/forecast` (`recordId`, `category`: PIPELINE, BEST_CASE, COMMIT or OMITTED; `null` clears it). COMMIT needs an amount and a close date. The override keeps who set it and when. Won deals are CLOSED; lost deals are OMITTED. The **Open deals forecast** view lists open deals with their override.

**Quotas.** Set `CTA_SALES_QUOTAS_INR` in the app's settings, in INR per month, by the same owner names as routing:

```json
{ "default": { "Gagana": 500000, "Prithvin": 400000 }, "2027-01": { "Gagana": 600000 } }
```

A month entry overrides the default for that owner. A deal's owner is **Sales owner**, copied from the enquiry's owner when the enquiry is converted.

The Monday weekly report shows, each with its formula: deal win rate by count and value for the week, weighted pipeline (amount × stage probability: New 10 %, Screening 20 %, Meeting 40 %, Proposal 60 %), the month's forecast by category and each owner's quota attainment. Foreign-currency amounts use the rates in `CTA_FX_RATES_TO_INR` on the day the report runs; deals without an amount, a rate or a close date are counted and named, not guessed.
