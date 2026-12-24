import { fail } from 'src/domain/command-result';
import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { describeLimit, isSpecUsable, judgeTests, specHash, traceLots, type SpecLimit, type TestResult } from 'src/vendors/domain/lot-quality';
import { addDays, listOf, numberOf, round, textOf } from 'src/vendors/domain/record-values';
import { ISSUE_CATEGORIES, ISSUE_SEVERITIES } from 'src/vendors/schema/vendor-values';

import { amount, invalid, isFailure, noteField, productField, reasonField, required, requireRecord, samePersonRefusal, text, today, vendorField } from './action-helpers';
import { syncOrderReceipts } from './purchasing.actions';
import type { ActionContext, ActionField, VendorAction } from './vendor-action.types';

const limitsOf = (spec: CrmRecord) => listOf<SpecLimit>(spec.limits);
const resultsOf = (lot: CrmRecord) => listOf<TestResult>(lot.testResults);

const approvedSpec = async (lot: CrmRecord, context: ActionContext) =>
  (await context.gateway.listRecordsWhere('qualitySpec', { productId: { eq: String(lot.productId) } }, 100)).filter(isSpecUsable).sort((left, right) => Number(right.version ?? 0) - Number(left.version ?? 0))[0];

const NO_SPEC = 'There is no approved quality specification for this product yet';

export const QUALITY_ACTIONS: readonly VendorAction[] = [
  {
    name: 'draft-spec',
    label: 'Draft a quality specification',
    objectName: 'qualitySpec',
    kind: 'create',
    help: 'A new version starts from the approved one.',
    fields: [productField, { name: 'market', label: 'Market or customer rule', type: 'text', help: 'For example: EU, India, or a customer name' }],
    run: async ({ input, context }) => {
      const product = await requireRecord(context.gateway, 'product', input.productId, 'Product');
      if (isFailure(product)) return product;
      const versions = await context.gateway.listRecordsWhere('qualitySpec', { productId: { eq: product.id } }, 100);
      const draft = versions.find((spec) => spec.status === 'DRAFT');
      if (draft !== undefined) return invalid(`${String(draft.name)} is still a draft`, { recordId: draft.id });
      const version = Math.max(0, ...versions.map((spec) => Number(spec.version ?? 0))) + 1;
      const current = versions.filter(isSpecUsable).at(-1);
      return { message: `Drafted specification ${version} for ${String(product.name)}`, create: { key: `quality-spec:${product.id}@${version}`, label: `${String(product.name)} · specification ${version}`, data: { productId: product.id, version, status: 'DRAFT', market: text(input, 'market') ?? textOf(current?.market) ?? null, limits: current === undefined ? [] : limitsOf(current), draftedBy: context.actor.id } } };
    },
  },
  {
    name: 'set-limit',
    label: 'Add or change a limit',
    objectName: 'qualitySpec',
    kind: 'change',
    from: ['DRAFT'],
    fields: [
      { name: 'label', label: 'Test', type: 'text', isRequired: true, help: 'For example: Lead, moisture, or total bacosides' },
      { name: 'minimum', label: 'At least', type: 'number' },
      { name: 'maximum', label: 'At most', type: 'number' },
      { name: 'expected', label: 'Or expected result in words', type: 'text', help: 'For example: Absent in 25 g' },
      { name: 'unit', label: 'Unit', type: 'text' },
      { name: 'method', label: 'Method', type: 'text' },
      { name: 'isOptional', label: 'Not needed for every lot', type: 'boolean' },
    ],
    run: async ({ record, input, context }) => {
      const minimum = amount(input, 'minimum') ?? null;
      const maximum = amount(input, 'maximum') ?? null;
      const expected = text(input, 'expected') ?? null;
      if (expected === null ? minimum === null && maximum === null : minimum !== null || maximum !== null) return invalid('Give a number limit or an expected result in words, not both');
      if (minimum !== null && maximum !== null && minimum > maximum) return invalid('The lower limit is above the upper one');
      const code = required(input, 'label').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (code === '') return invalid('Name the test');
      const limit: SpecLimit = { code, label: required(input, 'label'), unit: text(input, 'unit') ?? null, minimum, maximum, expected, method: text(input, 'method') ?? null, isRequired: input.isOptional !== true };
      return { message: `${limit.label}: ${describeLimit(limit)}`, patch: { limits: [...limitsOf(record).filter((existing) => existing.code !== code), limit], draftedBy: context.actor.id } };
    },
  },
  {
    name: 'remove-limit',
    label: 'Remove a limit',
    objectName: 'qualitySpec',
    kind: 'change',
    from: ['DRAFT'],
    fields: [{ name: 'label', label: 'Test', type: 'text', isRequired: true }, reasonField()],
    run: async ({ record, input, context }) => {
      const limits = limitsOf(record).filter((limit) => limit.label.toLowerCase() !== required(input, 'label').toLowerCase());
      return limits.length === limitsOf(record).length ? invalid('There is no such test in this draft') : { message: `Removed ${required(input, 'label')}`, reason: text(input, 'reason'), patch: { limits, draftedBy: context.actor.id } };
    },
  },
  {
    name: 'approve-spec',
    label: 'Approve the specification',
    objectName: 'qualitySpec',
    kind: 'change',
    from: ['DRAFT'],
    role: 'quality',
    isRisky: true,
    help: 'Lots not yet decided are judged against it from now on.',
    fields: [noteField()],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.draftedBy], 'drafted this specification');
      if (samePerson !== undefined) return samePerson;
      if (!limitsOf(record).some((limit) => limit.isRequired)) return invalid('Add at least one test that every lot needs');
      return {
        message: `Specification ${String(record.version)} approved`,
        reason: text(input, 'note'),
        evidence: { limits: limitsOf(record) },
        patch: { status: 'APPROVED', approvedBy: context.actor.name, approvedAt: context.now.toISOString(), approvedHash: specHash(record) },
        after: async (recordId) => {
          for (const earlier of await context.gateway.listRecordsWhere('qualitySpec', { productId: { eq: String(record.productId) } }, 100)) {
            if (earlier.id !== recordId && earlier.status === 'APPROVED') await context.gateway.updateRecord('qualitySpec', earlier.id, { status: 'RETIRED' });
          }
        },
      };
    },
  },
  {
    name: 'record-test',
    label: 'Enter a test result',
    objectName: 'materialLot',
    kind: 'change',
    from: ['QUARANTINE'],
    role: 'quality',
    fields: [
      { name: 'test', label: 'Test', type: 'text', isRequired: true, help: 'As named in the specification' },
      { name: 'value', label: 'Result', type: 'text', isRequired: true, help: 'A number, "<0.01", "Not detected" or the words the specification expects' },
      { name: 'lab', label: 'Laboratory', type: 'text', isRequired: true },
      { name: 'reference', label: 'Report number', type: 'text' },
      { name: 'replacesReason', label: 'Why it is tested again', type: 'longText', help: 'Needed if this test already has a result' },
    ],
    run: async ({ record, input, context }) => {
      const spec = await approvedSpec(record, context);
      if (spec === undefined) return invalid(NO_SPEC);
      const limit = limitsOf(spec).find((candidate) => candidate.label.toLowerCase() === required(input, 'test').toLowerCase() || candidate.code === required(input, 'test').toUpperCase());
      if (limit === undefined) return invalid(`The specification has these tests: ${limitsOf(spec).map((candidate) => candidate.label).join(', ')}`);
      const results = resultsOf(record);
      if (results.some((result) => result.code === limit.code) && text(input, 'replacesReason') === undefined) return invalid(`${limit.label} already has a result. Say why it was tested again; the earlier result stays on record`);
      const result: TestResult = { code: limit.code, value: required(input, 'value'), lab: required(input, 'lab'), method: limit.method, reference: text(input, 'reference') ?? null, replacesReason: text(input, 'replacesReason') ?? null, by: context.actor.name, at: context.now.toISOString() };
      const testResults = [...results, result];
      const { verdict, lines } = judgeTests(limitsOf(spec), testResults);
      const outcome = lines.find((line) => line.code === limit.code)?.outcome;
      return { message: `${limit.label} ${result.value}: ${outcome === 'PASS' ? 'within' : 'outside'} the limit of ${describeLimit(limit)}`, reason: text(input, 'replacesReason'), evidence: result, data: { verdict, lines }, patch: { testResults, testVerdict: verdict, specKey: spec.createKey } };
    },
  },
  {
    name: 'release-lot',
    label: 'Release the lot',
    objectName: 'materialLot',
    kind: 'change',
    from: ['QUARANTINE'],
    role: 'quality',
    isRisky: true,
    fields: [{ name: 'acceptedKg', label: 'Accepted quantity (kg)', type: 'number', help: 'Leave empty to accept all of it' }, noteField()],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.receivedBy], 'received this lot');
      if (samePerson !== undefined) return samePerson;
      const spec = await approvedSpec(record, context);
      if (spec === undefined) return invalid(NO_SPEC);
      const { verdict, lines } = judgeTests(limitsOf(spec), resultsOf(record));
      if (verdict !== 'PASS') {
        const failed = lines.filter((line) => line.outcome === 'FAIL').map((line) => `${line.label} is ${line.value}, limit ${line.limit}`);
        const missing = lines.filter((line) => line.outcome === 'MISSING').map((line) => line.label);
        return fail('MISSING_REQUIRED_FIELDS', failed.length > 0 ? `Not released. ${failed.join('. ')}` : `Not released. Still to test: ${missing.join(', ')}`, { lines });
      }
      const blocking = (await context.gateway.listRecordsWhere('vendorIssue', { materialLotId: { eq: record.id } }, 100)).filter((issue) => issue.status !== 'CLOSED' && issue.severity !== 'MINOR');
      if (blocking.length > 0) return invalid(`Settle this first: ${blocking.map((issue) => String(issue.name)).join('; ')}`);
      const receivedKg = numberOf(record.receivedKg) ?? 0;
      const acceptedKg = amount(input, 'acceptedKg') ?? receivedKg;
      if (acceptedKg <= 0 || acceptedKg > receivedKg) return invalid(`Accept between 0 and ${receivedKg} kg. To refuse all of it, reject the lot`);
      return {
        message: `Released ${acceptedKg} of ${receivedKg} kg`,
        reason: text(input, 'note'),
        evidence: { specKey: spec.createKey, lines },
        patch: { status: 'RELEASED', testVerdict: verdict, specKey: spec.createKey, acceptedKg, rejectedKg: round(receivedKg - acceptedKg, 3), decidedBy: context.actor.name, decidedAt: context.now.toISOString(), statusNote: text(input, 'note') ?? null },
        after: async () => (textOf(record.purchaseOrderId) === undefined ? undefined : syncOrderReceipts(context.gateway, String(record.purchaseOrderId))),
      };
    },
  },
  {
    name: 'reject-lot',
    label: 'Reject the lot',
    objectName: 'materialLot',
    kind: 'change',
    from: ['QUARANTINE'],
    role: 'quality',
    isRisky: true,
    fields: [reasonField()],
    run: async ({ record, input, context }) => ({
      message: `Rejected ${String(record.receivedKg)} kg`,
      reason: text(input, 'reason'),
      patch: { status: 'REJECTED', acceptedKg: 0, rejectedKg: numberOf(record.receivedKg) ?? 0, decidedBy: context.actor.name, decidedAt: context.now.toISOString(), statusNote: input.reason },
      after: async () => (textOf(record.purchaseOrderId) === undefined ? undefined : syncOrderReceipts(context.gateway, String(record.purchaseOrderId))),
    }),
  },
  {
    name: 'recall-lot',
    label: 'Recall the lot',
    objectName: 'materialLot',
    kind: 'change',
    from: ['RELEASED'],
    role: 'quality',
    isRisky: true,
    help: 'Stops further use and lists every batch and customer it reached. It contacts nobody.',
    fields: [reasonField()],
    run: async ({ record, input }) => {
      const trace = traceLots([record], record.id);
      const batches = [...new Set(trace.uses.map((use) => use.batch))];
      return { message: batches.length === 0 ? 'Lot recalled. None of it was used' : `Lot recalled. It went into ${batches.join(', ')}`, reason: text(input, 'reason'), evidence: trace, data: trace, patch: { status: 'RECALLED', statusNote: input.reason } };
    },
  },
];

const ownerFields: ActionField[] = [{ name: 'ownerName', label: 'Owner', type: 'text', isRequired: true }, { name: 'dueOn', label: 'Due on', type: 'date', isRequired: true }];

export const ISSUE_ACTIONS: readonly VendorAction[] = [
  {
    name: 'open-issue',
    label: 'Report a vendor issue',
    objectName: 'vendorIssue',
    kind: 'create',
    help: 'A major or critical issue stops new orders until it is closed.',
    fields: [
      vendorField,
      { name: 'severity', label: 'Severity', type: 'select', options: ISSUE_SEVERITIES, isRequired: true },
      { name: 'category', label: 'Category', type: 'select', options: ISSUE_CATEGORIES, isRequired: true },
      { name: 'description', label: 'What happened', type: 'longText', isRequired: true },
      { name: 'materialLotId', label: 'Lot', type: 'record', target: 'materialLot' },
      { name: 'vendorApprovalId', label: 'Only for this approval', type: 'record', target: 'vendorApproval', help: 'Leave empty if it concerns everything we buy from them' },
      { name: 'quantityKg', label: 'Quantity affected (kg)', type: 'number' },
      ...ownerFields,
    ],
    run: async ({ input, context }) => {
      const vendor = await requireRecord(context.gateway, 'vendor', input.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      for (const [field, objectName, label] of [['materialLotId', 'materialLot', 'Lot'], ['vendorApprovalId', 'vendorApproval', 'Approval']] as const) {
        if (input[field] === undefined) continue;
        const linked = await requireRecord(context.gateway, objectName, input[field], label);
        if (isFailure(linked)) return linked;
        if (linked.vendorId !== vendor.id) return invalid(`That ${label.toLowerCase()} belongs to another vendor`);
      }
      const severity = required(input, 'severity');
      return {
        message: `Opened a ${severity.toLowerCase()} issue with ${String(vendor.name)}${severity === 'MINOR' ? '' : '. New orders wait until it is closed'}`,
        reason: text(input, 'description'),
        create: { label: `${String(vendor.name)} · ${required(input, 'description').slice(0, 80)}`, data: { ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)), status: 'OPEN', openedBy: context.actor.id } },
      };
    },
  },
  {
    name: 'contain-issue',
    label: 'Record what was done at once',
    objectName: 'vendorIssue',
    kind: 'change',
    from: ['OPEN'],
    fields: [{ name: 'containment', label: 'What was done at once', type: 'longText', isRequired: true }],
    run: async ({ input }) => ({ message: 'Containment recorded', reason: text(input, 'containment'), patch: { status: 'CONTAINED', containment: input.containment } }),
  },
  {
    name: 'plan-fix',
    label: 'Record the cause and the fix',
    objectName: 'vendorIssue',
    kind: 'change',
    from: ['OPEN', 'CONTAINED', 'ACTION_PLANNED'],
    fields: [{ name: 'rootCause', label: 'Cause', type: 'longText', isRequired: true }, { name: 'correctiveAction', label: 'Corrective action', type: 'longText', isRequired: true }, ...ownerFields],
    run: async ({ record, input }) =>
      record.status === 'OPEN' && record.severity !== 'MINOR' ? invalid('Record what was done at once first') : { message: `Fix planned. ${required(input, 'ownerName')} owns it, due ${required(input, 'dueOn')}`, patch: { status: 'ACTION_PLANNED', rootCause: input.rootCause, correctiveAction: input.correctiveAction, ownerName: input.ownerName, dueOn: input.dueOn } },
  },
  {
    name: 'confirm-fix',
    label: 'The fix is in place',
    objectName: 'vendorIssue',
    kind: 'change',
    from: ['ACTION_PLANNED'],
    fields: [{ name: 'proof', label: 'Proof', type: 'longText', isRequired: true }],
    run: async ({ input, context }) => ({ message: 'Fix in place. Its effect still has to be checked', reason: text(input, 'proof'), patch: { status: 'ACTION_DONE', actionDoneBy: context.actor.id, dueOn: addDays(today(context), 30) } }),
  },
  {
    name: 'check-effect',
    label: 'Check that the fix worked',
    objectName: 'vendorIssue',
    kind: 'change',
    from: ['ACTION_DONE'],
    role: 'quality',
    fields: [{ name: 'outcome', label: 'Did it work?', type: 'select', isRequired: true, options: [['WORKED', 'Yes, it has not come back', 'green'], ['NOT_YET', 'No', 'red']] }, { name: 'grounds', label: 'What you checked', type: 'longText', isRequired: true }],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.actionDoneBy], 'confirmed this fix');
      if (samePerson !== undefined) return samePerson;
      return input.outcome === 'WORKED'
        ? { message: 'Issue closed. The fix works', reason: text(input, 'grounds'), patch: { status: 'CLOSED', effectCheck: input.grounds, effectCheckedBy: context.actor.name, closedAt: context.now.toISOString() } }
        : { message: 'The fix did not work. A new one is needed', reason: text(input, 'grounds'), patch: { status: 'CONTAINED', effectCheck: input.grounds, effectCheckedBy: context.actor.name } };
    },
  },
  {
    name: 'close-minor-issue',
    label: 'Close without a fix',
    objectName: 'vendorIssue',
    kind: 'change',
    from: ['OPEN', 'CONTAINED'],
    role: 'quality',
    isAvailable: (record) => record.severity === 'MINOR',
    fields: [reasonField()],
    run: async ({ record, input, context }) => (record.severity === 'MINOR' ? { message: 'Minor issue closed', reason: text(input, 'reason'), patch: { status: 'CLOSED', closedAt: context.now.toISOString() } } : invalid('Only a minor issue can be closed without a checked fix')),
  },
  {
    name: 'change-severity',
    label: 'Change the severity',
    objectName: 'vendorIssue',
    kind: 'change',
    from: ['OPEN', 'CONTAINED', 'ACTION_PLANNED', 'ACTION_DONE'],
    role: 'quality',
    fields: [{ name: 'severity', label: 'Severity', type: 'select', options: ISSUE_SEVERITIES, isRequired: true, prefillFrom: 'severity' }, reasonField()],
    run: async ({ record, input, context }) => samePersonRefusal(context, [record.openedBy], 'reported this issue') ?? { message: `Severity is now ${required(input, 'severity').toLowerCase()}`, reason: text(input, 'reason'), evidence: { before: record.severity, after: input.severity }, patch: { severity: input.severity } },
  },
];
