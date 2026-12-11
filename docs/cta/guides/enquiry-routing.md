# Assigning enquiries to sales owners

Every 10 minutes the CRM gives each new, unassigned enquiry an owner and writes the reason on the enquiry ("Why assigned"). A name typed into "Assigned to" by hand is never changed. Escalations (legal wording or the excluded party) always go to Anish and are never auto-replied. Enquiries that cannot be placed wait in the **Unassigned enquiries** view.

Set the rules in the app's settings as `CTA_ROUTING_RULES`. Example:

```json
{
  "owners": [
    { "name": "Gagana", "maxOpen": 40 },
    { "name": "Prithvin" },
    { "name": "Shaziya", "active": true }
  ],
  "rules": [
    { "id": "contract-manufacturing", "owner": "Shaziya", "classifications": ["CM_ENQUIRY"] },
    { "id": "bacopa-ashwagandha", "owner": "Gagana", "productKeywords": ["bacopa", "brahmi", "ashwagandha"] },
    { "id": "europe-tier-a", "owner": "Prithvin", "destinations": ["hamburg", "rotterdam", "antwerp"], "tiers": ["A"] }
  ],
  "escalationOwner": "Anish"
}
```

How it decides:

1. Rules are read top to bottom. A rule matches when every condition it lists matches: `classifications`, `sources` (INDIAMART, EXPORTERSINDIA, WEBSITE, EMAIL) and `tiers` (the buyer company's tier) must equal; `productKeywords` and `destinations` only need to appear in the enquiry's subject, spec, product or destination.
2. The first matching rule whose owner is active and below `maxOpen` open enquiries (New, Qualified or Quoted) wins.
3. If no rule fits, the active owner with the fewest open enquiries gets it.
4. If every owner is inactive or full, the enquiry stays unassigned with that reason.

The names are free text and are shown as written; use the names the team uses in the CRM. To take someone out for leave, set `"active": false`. The routing can also be run by hand with `POST /s/enquiries/route`.
