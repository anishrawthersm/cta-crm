import { extractQuantityFromText, parseQuantityUnit } from 'src/domain/quantity';

// Deterministic planner (ADR 0009): the floor that keeps the CRM usable with AI off. It covers the
// common phrasings in English; the AI planner handles everything else.
export type RulePlan = { command: string; arguments: Record<string, string | number> };

const INCOTERM = /\b(EXW|FOB|CIF|CFR|DAP|DDP|FCA|CIP)\b/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /\+?\d[\d\s-]{8,}\d/;
const PRICE = /(?:₹|rs\.?|inr|\$|usd|€|eur)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:\/|per|a|an)\s*(kg|kgs|kilo|mt|ton|tonne|g|quintal|lb)\b/i;
const QUANTITY_WORD = /\b(\d[\d,]*(?:\.\d+)?)\s*(kgs?|kilos?|mt|tons?|tonnes?|quintals?|qtl|lbs?|g)\b/i;

const clean = (value: string | undefined) => (value ?? '').replace(/^[\s:,-]+|[\s.,?!]+$/g, '').replace(/^(the|a|an)\s+/i, '').trim();

const currencyOf = (text: string) => (/\$|usd/i.test(text) ? 'USD' : /€|eur/i.test(text) ? 'EUR' : 'INR');

const withQuantity = (text: string, args: Record<string, string | number>) => {
  const quantity = extractQuantityFromText(text);
  if (quantity !== undefined) {
    args.quantity = quantity.quantity;
    args.unit = quantity.unit;
  }
  return args;
};

// Product = the words after the quantity (or after "for"), up to an Incoterm, "to", "from" or punctuation.
const productAfterQuantity = (text: string) => {
  const match = QUANTITY_WORD.exec(text);
  const rest = match === null ? text : text.slice((match.index ?? 0) + match[0].length);
  return clean(rest.replace(/^\s*(of)\s+/i, '').split(/\b(?:EXW|FOB|CIF|CFR|DAP|DDP|FCA|CIP)\b|\s(?:to|for delivery|delivered|at|by)\s|[,;.]/i)[0]);
};

type Rule = { test: RegExp; build: (match: RegExpExecArray, text: string) => RulePlan | undefined };

const RULES: Rule[] = [
  { test: /^(help|menu|what can you do|options)\b/i, build: () => ({ command: 'help', arguments: {} }) },
  { test: /\b(ai|claude)\b.*\b(cost|spend|spent|budget)\b|\bhow much\b.*\bai\b/i, build: () => ({ command: 'ai-spend', arguments: {} }) },
  { test: /^(?!.*\b(from|wants|needs)\b).*\b(new|any|fresh)\b.*\b(enquir|inquir)\w*|\bwhat came in\b/i, build: (_match, text) => ({ command: 'whats-new', arguments: { days: /week/i.test(text) ? 7 : /yesterday/i.test(text) ? 2 : /month/i.test(text) ? 30 : 1 } }) },
  { test: /\b(who should i (chase|call|follow up)|chase list|need(s)? (a )?follow[- ]?up|quotes? to chase)\b/i, build: () => ({ command: 'chase-list', arguments: {} }) },
  { test: /\b(cheapest|lowest|best)\b(?:\s+(?:price|rate|quote))?(?:\s+(?:for|of|on))?\s+(.+?)(?:\s+(?:quote|price|rate)s?)?(?:\s+(?:this|last)\s+(week|month|quarter))?\s*\??$/i,
    build: (match) => ({ command: 'cheapest-supplier-quote', arguments: { product: clean(match[2]), ...(match[3] ? { days: match[3].toLowerCase() === 'week' ? 7 : match[3].toLowerCase() === 'month' ? 31 : 92 } : {}) } }) },
  { test: /^(?:who|which vendors?|which suppliers?)\s+(?:can|could)\s+(?:supply|sell|provide)(?:\s+us)?\s+(.+?)\s*\??$|^(?:show\s+)?approved\s+(?:vendors?|suppliers?)\s+(?:for|of)\s+(.+?)\s*\??$/i, build: (match) => ({ command: 'who-can-supply', arguments: { product: clean(match[1] ?? match[2]) } }) },
  { test: /^is\s+(.+?)\s+(?:an?\s+)?approved(?:\s+(?:vendor|supplier))?\s*\??$|^can we (?:buy|order) from\s+(.+?)\s*\??$|^vendor status (?:of|for)\s+(.+?)\s*\??$/i, build: (match) => ({ command: 'vendor-status', arguments: { company: clean(match[1] ?? match[2] ?? match[3]) } }) },
  { test: /\b(waiting|pending|late|overdue|open|due|to do)\b.*\b(vendors?|suppliers?)\b|\bvendor (work|desk|to-?dos?)\b/i, build: () => ({ command: 'vendor-work', arguments: {} }) },
  { test: /\b(overdue|late)\b.*\b(case|complaint|service|ticket)s?\b|\bwhat'?s overdue\b|\bsla\b/i, build: () => ({ command: 'overdue-cases', arguments: {} }) },
  { test: /\b(reorder|re-order|renewal)s?\b/i, build: () => ({ command: 'reorders-due', arguments: {} }) },
  { test: /\b(export|give me|download)\b.*\borders?\b|\borders?\b.*\b(tally|zoho books|accounts)\b/i, build: () => ({ command: 'export-orders', arguments: {} }) },
  { test: /\b(stop|don'?t|never)\s+(emailing|email|mailing|sending (mail|email)s? to)\s+(\S+@\S+)/i, build: (match) => ({ command: 'stop-emailing', arguments: { email: clean(match[4]) } }) },
  { test: /^(?:tell me about|what do we know about|show me|who is|info on)\s+(.+?)\s*\??$/i, build: (match) => ({ command: 'company-summary', arguments: { company: clean(match[1]) } }) },
  { test: /^(?:turn|convert|make)\s+(?:the\s+)?(.+?)\s+enquiry\s+(?:into|to)\s+(?:an?\s+)?(?:deal|opportunity)/i, build: (match) => ({ command: 'convert-enquiry', arguments: { enquiry: clean(match[1]) } }) },
  { test: /\b(?:mark|set)\s+(?:the\s+)?(.+?)\s+enquiry\s+(?:as\s+)?(qualified|quoted|duplicate|disqualified|not serious|spam|new)\b(?:\s*[,-]?\s*(?:because|reason:?)?\s*(.+))?/i,
    build: (match) => ({ command: 'enquiry-status', arguments: { enquiry: clean(match[1]), status: /not serious|spam|disqualified/i.test(match[2] ?? '') ? 'DISQUALIFIED' : String(match[2]).toUpperCase(), ...(match[3] ? { reason: clean(match[3]) } : {}) } }) },
  { test: /^(?:the\s+)?(.+?)\s+enquiry\s+is\s+(?:a\s+)?(duplicate|not serious|spam|qualified)/i,
    build: (match) => ({ command: 'enquiry-status', arguments: { enquiry: clean(match[1]), status: /duplicate/i.test(match[2] ?? '') ? 'DUPLICATE' : /qualified/i.test(match[2] ?? '') ? 'QUALIFIED' : 'DISQUALIFIED' } }) },
  { test: /\bdraft\b.*\bquot(?:e|ation)\s+for\s+(?:the\s+)?(.+?)(?:\s+enquiry)?(?:\s+at\s+(\d+(?:\.\d+)?)\s*%(?:\s+margin)?)?(?:\s+in\s+(usd|inr|eur|gbp|aed))?\s*\.?$/i,
    build: (match) => ({ command: 'draft-quote', arguments: { enquiry: clean(match[1]), ...(match[2] ? { marginPercent: Number(match[2]) } : {}), ...(match[3] ? { currency: match[3].toUpperCase() } : {}) } }) },
  { test: /^(?:we\s+)?won\s+(?:the\s+)?(.+?)(?:\s+(?:quote|quotation|deal|order))?\s*!?\.?$/i, build: (match) => ({ command: 'quote-action', arguments: { quotation: clean(match[1]), action: 'win' } }) },
  { test: /^(?:we\s+)?lost\s+(?:the\s+)?(.+?)(?:\s+(?:quote|quotation|deal))?(?:\s+(?:on|because of|due to|because)\s+(.+?))?\s*\.?$/i,
    build: (match) => ({ command: 'quote-action', arguments: { quotation: clean(match[1]), action: 'lose', ...(match[2] ? { reason: clean(match[2]) } : {}) } }) },
  { test: /^approve\s+(?:the\s+)?(.+?)(?:\s+(?:quote|quotation))?\s*\.?$/i, build: (match) => ({ command: 'quote-action', arguments: { quotation: clean(match[1]), action: 'approve' } }) },
  { test: /\b(?:submit|send)\s+(?:the\s+)?(.+?)\s+(?:quote|quotation)\s+for\s+approval/i, build: (match) => ({ command: 'quote-action', arguments: { quotation: clean(match[1]), action: 'submit' } }) },
  { test: /^(?:the\s+)?(.+?)\s+(?:quote|quotation)\s+(?:has\s+)?expired/i, build: (match) => ({ command: 'quote-action', arguments: { quotation: clean(match[1]), action: 'expire' } }) },
  { test: /^(?:send|email)\s+(?:the\s+)?(.+?)\s+(?:quote|quotation)\b(?!.*approval)|^(?:the\s+)?(.+?)\s+(?:quote|quotation)\s+(?:has\s+)?gone\s+to/i, build: (match) => ({ command: 'send-quote', arguments: { quotation: clean(match[1] ?? match[2]) } }) },
  { test: /\b(?:open|log|raise|new)\s+(?:a\s+)?(complaint|case|ticket|issue)\s+(?:for|from)\s+(.+?)\s*[:,-]\s*(.+)$/i,
    build: (match) => ({ command: 'open-case', arguments: { customer: clean(match[2]), subject: clean(match[3]), ...(/complaint/i.test(match[1] ?? '') ? { category: /coa|msds|invoice|document|certificate/i.test(match[3] ?? '') ? 'DOCUMENTATION' : 'QUALITY_COMPLAINT' } : /coa|msds|invoice|certificate/i.test(match[3] ?? '') ? { category: 'DOCUMENTATION' } : {}) } }) },
  { test: /^(close|resolve|reopen)\s+(?:the\s+)?(.+?)\s+case\b(?:\s*[,-]?\s*(?:because|as|reason:?|we)?\s*(.+))?/i,
    build: (match) => ({ command: 'case-action', arguments: { case: clean(match[2]), action: String(match[1]).toLowerCase(), ...(match[3] ? (String(match[1]).toLowerCase() === 'reopen' ? { reason: clean(match[3]) } : { resolution: /replac|re-?ship/i.test(match[3]) ? 'REPLACED' : /credit/i.test(match[3]) ? 'CREDIT_NOTE' : 'ANSWERED' }) : {}) } }) },
  { test: /^(.+?)\s+and\s+(.+?)\s+are\s+the\s+same(?:\s+company)?\s*\.?$/i, build: (match) => ({ command: 'merge-companies', arguments: { keep: clean(match[1]), duplicate: clean(match[2]) } }) },
  { test: /^(?:email|mail|write to|tell)\s+(.+?)\s+(?:that|saying|to say)\s+(.+)$/i, build: (match) => ({ command: 'send-email', arguments: { to: clean(match[1]), message: String(match[2]).trim().replace(/[.!]+$/, '') } }) },
  { test: /^publish\s+(?:the\s+)?(.+?)(?:\s+sequence)?\s*\.?$/i, build: (match) => ({ command: 'publish-sequence', arguments: { sequence: clean(match[1]) } }) },
  { test: /^(?:put|enrol|enroll|start)\s+(.+?)\s+(?:on|in|into|to)\s+(?:the\s+)?(.+?)(?:\s+(?:follow-?up|sequence))?\s*\.?$/i, build: (match) => ({ command: 'enroll-in-sequence', arguments: { person: clean(match[1]), sequence: clean(match[2]) } }) },
  { test: /^add\s+(?:a\s+)?(?:contact:?\s+)?(.+?)\s+(?:from|at|of)\s+([^,]+?)(?=\s+\S+@|,|$)(.*)$/i,
    build: (match) => {
      const rest = match[3] ?? '';
      const email = EMAIL.exec(rest)?.[0];
      const phone = PHONE.exec(rest.replace(EMAIL, ''))?.[0];
      return { command: 'add-contact', arguments: { name: clean(match[1]), company: clean(match[2]), ...(email ? { email } : {}), ...(phone ? { phone: phone.trim() } : {}) } };
    } },
  // Supplier quotes: "<supplier> quoted <product> at ₹2,450 a kg, 1 MT, ex-Bangalore"; "Ravi from Sami quoted …".
  { test: /^(?:(?:\w+)\s+from\s+)?(.+?)\s+(?:quoted|offered|gave (?:a )?(?:price|rate) (?:for|of))\s+(.+?)\s+(?:at|@|for)\s+(.+)$/i,
    build: (match, text) => {
      const price = PRICE.exec(match[3] ?? '');
      if (price === null) return undefined;
      const afterPrice = (match[3] ?? '').slice((price.index ?? 0) + price[0].length);
      const quantity = QUANTITY_WORD.exec(afterPrice);
      const location = /\bex[- ]?(?:works\s+)?([A-Za-z ]+?)(?:[,.]|$)/i.exec(afterPrice)?.[1];
      return {
        command: 'record-supplier-quote',
        arguments: {
          supplier: clean(match[1]), product: clean(match[2]), price: Number(String(price[1]).replace(/,/g, '')), currency: currencyOf(text),
          priceUnit: parseQuantityUnit(String(price[2])) ?? 'KG',
          ...(quantity ? { quantity: Number(String(quantity[1]).replace(/,/g, '')), quantityUnit: parseQuantityUnit(String(quantity[2])) ?? 'KG' } : {}),
          ...(location ? { location: clean(location) } : {}),
        },
      };
    } },
  // Enquiries: "Log an enquiry: Sami Labs wants 500 kg Ashwagandha 5% CIF Hamburg"; "new enquiry from X for 1 MT Y".
  { test: /^(?:log|record|add|new)?\s*(?:an?\s+)?(?:enquiry|inquiry|requirement)?\s*:?\s*(?:from\s+)?(.+?)\s+(?:wants|needs|is asking for|asked for|requires|for)\s+(.+)$/i,
    build: (match, text) => {
      if (!/\d/.test(match[2] ?? '') && !/enquir|inquir|requirement/i.test(text)) return undefined;
      const destination = /\b(?:[Tt]o|CIF|CFR|DAP|DDP|cif|cfr|dap|ddp|delivered (?:to|at))\s+([A-Z][A-Za-z ]+?)(?:[,.]|$)/.exec(match[2] ?? '')?.[1];
      return {
        command: 'log-enquiry',
        arguments: withQuantity(match[2] ?? '', {
          buyer: clean(match[1].replace(/^(?:log|record|add|new)?\s*(?:an?\s+)?(?:enquiry|inquiry)\s*:?\s*(?:from\s+)?/i, '')),
          product: productAfterQuantity(match[2] ?? ''),
          ...(INCOTERM.exec(match[2] ?? '') ? { incoterm: String(INCOTERM.exec(match[2] ?? '')?.[1]).toUpperCase() } : {}),
          ...(destination ? { destination: clean(destination) } : {}),
        }),
      };
    } },
];

export const planWithRules = (text: string): RulePlan | undefined => {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  for (const rule of RULES) {
    const match = rule.test.exec(trimmed);
    if (match === null) continue;
    const plan = rule.build(match, trimmed);
    if (plan !== undefined) return plan;
  }
  return undefined;
};
