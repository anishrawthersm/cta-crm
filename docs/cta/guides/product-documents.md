# Product documents: COA, MSDS, spec sheets and certificates

Buyers of extracts ask for a COA for the lot they will receive, an MSDS, a specification sheet and certificates (organic, halal, kosher, GMP, FSSAI, ISO). The CRM keeps these as **Product documents**: one record per version, reviewed before a buyer can receive it. Nothing is ever emailed from here. Linking a document to a quotation or a case only records which version was used; you still send the file yourself.

**1. Add a document.** Create a Product document on the product, choose its **Type**, upload the **File**, and fill in:

- **Lot or batch** for a COA (required: a COA always names its lot).
- **Certificate** (organic, halal and so on) and **Valid until** for a certificate.
- **Valid until** for anything else that expires (a COA's retest date, a spec sheet you want reviewed again). Leave it empty for no expiry. The document is good through the end of that day in India.
- **Who may receive it**: Internal only (the default), Customer on request, or Public.

**2. Review.** `POST /s/product-documents/manage` with `{"action": "submit", "documentId": "..."}` checks the record and says what is missing in plain words (no file, a COA without a lot, a certificate without its name or date, a date already passed). It then numbers the version and moves it to **In review**. Versions are counted per product, type and lot (per certificate for certificates), so lot BCP-2412 and lot BCP-2501 each have their own COA history. The **Documents to review** view lists what is waiting.

The reviewer approves with `{"action": "approve", "documentId": "..."}` or sends it back with `{"action": "reject", "documentId": "...", "reason": "..."}`. Approving records who reviewed it and when, and marks the earlier approved version of the same product, type and lot **Superseded**. An older version cannot be approved over a newer approved one. Approval also stores a fingerprint of the file, type, lot, certificate, audience and date; if any of these is edited afterwards the document can no longer be attached until a new version is reviewed.

**3. Use it.** `{"action": "attach", "documentId": "...", "quotationId": "..."}` (or `"serviceCaseId"`) links a document to a quotation or a case; buyer requests for documents arrive as cases in the "Documents (COA / MSDS / invoice)" category. Only an Approved, unexpired document for customers (on request or public) can be attached. Anything else is refused with the reason, for example "not reviewed yet", "replaced by …@2", "expired after 2026-12-31" or "for internal use only". A quotation for one product will not take another product's document. Linking the same version twice records it once. The links show as **Documents used** on the quotation, the case and the document.

**What a buyer can receive.** The **What a buyer can receive** view lists approved customer-facing documents. `{"action": "buyer-pack", "productId": "..."}` returns, per product (all products without `productId`), the current approved, unexpired, customer-facing documents and whether a COA or MSDS is still missing.

**Expiry and the digest.** Every day at 05:35 IST (or `POST /s/product-documents/expire`) documents in review or approved whose valid-until day has passed are marked **Expired** (drafts stay editable). The 08:15 daily digest lists approved documents that expire in the next 30 days and the products with no COA or MSDS a buyer can receive. Only products marked **Stocked** or on an open quotation (draft, awaiting approval, approved or sent) are checked, so the list stays about products a buyer can actually order.
