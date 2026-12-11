# Reviewing real enquiries (the M2 gate)

`INSTRUCTIONS.md` §7 says the email parser is done when 50 real enquiries are parsed with at least 90 % correct classification, reviewed by Anish. This kit makes that one sitting with a spreadsheet. Nothing is sent anywhere and the mailbox is only read.

## 1. Collect about 50 emails

Either export emails from Zoho Mail as `.eml` files into one folder (select the emails, then More actions → Export), or let the engine read the mailbox directly with the read-only connector:

```bash
cd packages/twenty-cta
yarn review:collect --eml-dir ~/cta-review-emails --out ~/cta-review/sample.json --limit 50
# or, with IMAP enabled and the app password stored as CTA_ZOHO_MAIL_COM_MAIN on this computer:
yarn review:collect --imap-settings '{"host":"imap.zoho.com","username":"mail@centraltradeagency.com"}' --out ~/cta-review/sample.json --limit 50
```

The mailbox is opened with EXAMINE and messages are fetched with BODY.PEEK, so nothing is marked read, moved or deleted and the forward to Stingo CRM is untouched. Any email mentioning SA Rawther Spices P Ltd is kept only as a "withheld" line: no sender, subject or text leaves the mailbox.

## 2. Make the review sheet

```bash
cd packages/twenty-apps/internal/cta-crm
yarn review:sheet --sample ~/cta-review/sample.json --out ~/cta-review/review.csv --catalogue products.csv
```

`--catalogue` is optional: a CSV with a `name` column (and `botanical` if you have it), so products are matched by name. Open `review.csv` in Excel or Google Sheets. Each row shows what the CRM decided (`predicted_*`) and why.

## 3. Correct only what is wrong

Leave a `correct_*` cell blank when the prediction is right. Where it is wrong, type the right value:

- `correct_class`: one of ENQUIRY, CM_ENQUIRY, QTY_UNSTATED, PORTAL_BROADCAST, NOISE, ESCALATE
- `correct_product`: the product name as it should read
- `correct_quantity_kg`: the quantity in kg
- `notes`: anything worth remembering

Save as CSV.

## 4. Score it

```bash
yarn review:score --sample ~/cta-review/sample.json --sheet ~/cta-review/review.csv --report ~/cta-review/report.md --dataset ~/cta-review/labelled.json
```

The report gives the share classified correctly, product and quantity accuracy for enquiries, any missed escalation, and PASS or NOT YET against the gate (at least 90 % and no missed escalation). `labelled.json` is the reviewed set in the eval format: the AI parser can be scored on it with `yarn ai:eval --dataset labelled.json --workspace <id>` once the Anthropic key is set, and it can become a regression set for the rules. Keep the review files out of git: they hold real customer email.
