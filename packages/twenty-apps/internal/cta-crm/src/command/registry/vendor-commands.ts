import { indiaDate } from 'src/domain/product-documents';
import type { ActionContext } from 'src/vendors/actions/vendor-action.types';
import { loadDeskData } from 'src/vendors/desk/desk-data';
import { buildRecordPanel } from 'src/vendors/desk/record-panel';
import { findSuppliers } from 'src/vendors/desk/vendor-search';
import { buildWorkList } from 'src/vendors/desk/work-list';
import { EMPTY_TEAM } from 'src/vendors/domain/vendor-team';
import { readVendorSettings } from 'src/vendors/logic-functions/read-vendor-settings';

import type { CommandContext, CommandDefinition } from '../command.types';
import { findCompany, findNamed, listLines } from './helpers';

const MOST_LINES = 8;

// These commands only read, so they carry no role.
const readingContext = ({ gateway, actor, now }: CommandContext): ActionContext => ({ gateway, now, actor: { id: actor, name: actor, isPerson: false }, team: EMPTY_TEAM, settings: readVendorSettings() });

export const VENDOR_COMMANDS: CommandDefinition[] = [
  {
    name: 'vendor-work',
    summary: 'List vendor work that is late or waiting',
    examples: ["What's waiting with vendors?", 'Anything late with vendors?'],
    risk: 'read',
    args: [],
    plan: async (_args, { gateway, now }) => {
      const work = buildWorkList(await loadDeskData(gateway), indiaDate(now));
      const late = work.filter((item) => item.isLate).length;
      const lines = work.slice(0, MOST_LINES).map((item) => `${item.title}: ${item.detail}${item.dueOn === null ? '' : `, ${item.isLate ? 'late since' : 'by'} ${item.dueOn}`}`);
      return { kind: 'answer', outcome: { message: `${work.length} open with vendors, ${late} late:\n${listLines(lines, 'Nothing is waiting.')}${work.length > MOST_LINES ? '\nThe rest is on the Vendor desk.' : ''}` } };
    },
  },
  {
    name: 'who-can-supply',
    summary: 'Show which vendors can supply a product now, and why the others cannot',
    examples: ['Who can supply Bacopa herb?', 'Approved vendors for Turmeric?'],
    risk: 'read',
    args: [{ name: 'product', type: 'string', description: 'Product name as the owner says it', required: true, question: 'Which product?' }],
    plan: async (args, context) => {
      const product = await findNamed(context, 'product', String(args.product), 'product', 'product');
      if ('plan' in product) return product.plan;
      const suppliers = await findSuppliers(product.record.id, readingContext(context));
      const lines = suppliers.slice(0, MOST_LINES).map((supplier) => `${supplier.vendorName}: ${supplier.isUsable ? 'can be ordered from now' : `not now. ${supplier.reasons.slice(0, 2).join('. ')}`}${supplier.lastPricePerKgInr === null ? '' : `, last price ₹${supplier.lastPricePerKgInr}/kg`}`);
      return { kind: 'answer', outcome: { message: `Vendors for ${String(product.record.name)}:\n${listLines(lines, 'No vendor has quoted or been approved for this product.')}` } };
    },
  },
  {
    name: 'vendor-status',
    summary: 'Say whether a company is an approved vendor, and what is open with it',
    examples: ['Is Green Farm an approved vendor?', 'Can we buy from Green Farm?'],
    risk: 'read',
    args: [{ name: 'company', type: 'string', description: 'Company name', required: true, question: 'Which vendor?' }],
    plan: async (args, context) => {
      const company = await findCompany(context, String(args.company));
      if ('plan' in company) return company.plan;
      const vendor = (await context.gateway.listRecordsWhere('vendor', { companyId: { eq: company.record.id } }, 1))[0];
      const panel = vendor === undefined ? undefined : await buildRecordPanel('vendor', vendor.id, readingContext(context));
      if (panel === undefined) return { kind: 'answer', outcome: { message: `${String(company.record.name)} has no vendor file, so nothing is approved with them.` } };
      const approvals = panel.tables.find((table) => table.title === 'Approvals')?.rows ?? [];
      return { kind: 'answer', outcome: { message: `${panel.title}: ${panel.headline}\n${listLines(approvals.slice(0, MOST_LINES).map(([name, status, until]) => `${name}: ${String(status).toLowerCase()}${until === '–' ? '' : `, until ${until}`}`), 'No approval has been asked for yet.')}`, data: { vendorId: panel.recordId } } };
    },
  },
];
