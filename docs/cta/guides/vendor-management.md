# Vendor management: owner's guide

The CRM now follows a vendor from the first quote to the last bill. It checks each step against the rules, says what is missing, and keeps who decided what and why. **It never emails a vendor and never pays anyone.** Your team sends the messages and makes the payments, and records them here.

What is built and what is not, for each of the 144 requirements: `docs/cta/vendors/coverage.md`.

## Before first use

An administrator opens **Settings > Applications > CTA CRM** and fills in two settings.

**Vendor team** says who may decide, by login email:

```json
{ "approver": ["name@example.com"], "quality": ["name@example.com"], "finance": ["one@example.com", "two@example.com"], "buyer": [] }
```

- **approver** approves vendors, awards, orders, agreements and scorecards.
- **quality** confirms documents, tests and releases goods, and checks that a fix worked.
- **finance** approves bills and records payments. Two people are needed, because a change of bank details takes two approvals.
- **buyer** needs no entry: anyone who can sign in may enter and ask.

A role with nobody in it can do nothing, so nothing is approved by accident. One person may hold two roles, but nobody approves what they asked for themselves.

**Vendor settings** holds the buying company, your delivery sites, and the date of the exchange rates in **FX rates to INR**. Without that date foreign quotes are not compared.

```json
{ "buyingEntity": "CTA", "deliverySites": ["Plant 1"], "fxRatesAsOf": "2027-01-31" }
```

**Rules for finance to confirm before use:** a micro or small maker or service firm is due within the agreed days, at most 45 from delivery, or 15 with no agreement. Traders on the Udyam register are treated as not covered.

## Where to find it

- **Vendor management > Vendor desk** in the menu. *To do* lists what waits, late first. *Start something* has every new entry. *Who can supply* shows the vendors of one product, the usable ones first. *Overview* has counts, spend, and what ends soon.
- **Next step** beside every vendor record: what is missing, the steps you may take, and the history.
- **Vendor** tab on a company.
- **Talk to CRM**: "What's waiting with vendors?", "Who can supply Bacopa herb?", "Is Green Farm an approved vendor?"
- The **daily digest** lists vendor work that is late or due this week.

## The usual path

1. **Add a vendor.** Open the company, press **Add as a vendor**, then **Record the identity check** once you have looked the numbers up on the GST or FSSAI site. This approves nothing yet.
2. **Collect documents.** One person adds a document, someone in quality confirms it with the issuer.
3. **Ask for a vendor approval** for one product, delivery site and largest order. Rate the risk and send it. The approver sees what is missing. One approval never covers another product or site.
4. **Ask for prices.** Start a price request, add the vendors, and open it. Copy the prepared text into your own email. Enter the quotes as they come. After closing, quotes are compared in rupees with freight and charges.
5. **Award and order.** Propose an award; the approver decides. The order made from it is checked again, then approved by someone else.
6. **Receive goods.** Every lot waits in quarantine until quality has entered the required tests and released it.
7. **Enter the bill.** It is matched with the order and the goods released. Anything above that is held, with the reason. Finance approves, pays outside the CRM, and records the payment.
8. **Work out a scorecard** when you like: accepted quality, on time, correct bills, documents and issues.

## When something goes wrong

- **Bad goods or late papers:** report an issue. A major one stops new approvals and orders until quality confirms that the fix worked.
- **A vendor sends new bank details:** enter only the bank and the last four digits. Payments stop at once. Finance calls a contact you already had, never the one in the message, and two finance people approve.
- **Stop buying:** *Put on hold* stops everything with the vendor. *Suspend* stops one approval. *Start the exit* lists what to settle before you close it for good. Bills for goods already accepted can still be paid.

## Bringing in your vendor list

Save the list as CSV with a column for the vendor name and any of: code, type, legal name, country, GSTIN, PAN, Udyam number, size, FSSAI number.

```sh
yarn vendors:import --file vendors.csv --system Tally
```

This is a trial and changes nothing. The report in `import-reports/` has every line as new, changed, the same, or set aside with the reason. Correct the sheet, then run it again with `--apply`. An empty cell never clears anything, the same sheet can be run twice, and an import approves nobody.

## Good to know

- Lists can be edited like any Twenty record, but an approval, a specification or an agreement edited by hand stops counting until it is reviewed again.
- The rules are kept in **Vendor policies**. Draft a new one, see which decisions would change, and have someone else publish it. Without one the built-in rules apply.
- A **legal hold** is a mark on the vendor. It does not stop a Twenty administrator from deleting a record.
- Every day at 07:45 the CRM finishes any step that was cut short and reports history rows that were edited.
- `yarn seed:vendors` loads made-up vendors into a local test server.
