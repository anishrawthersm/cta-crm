import { applyImport } from 'src/import/apply-import';
import { IMPORT_PRESETS, type ImportPresetName } from 'src/import/import-presets';
import { planImport, type ImportPlan } from 'src/import/plan-import';

import type { CommandContext, CommandPlan } from './command.types';
import type { Attachment } from './engine-client';

export const MAX_SHEET_BYTES = 2 * 1024 * 1024;

export type InfeedResult =
  | { kind: 'text'; text: string; hints: Record<string, string | number> }
  | { kind: 'sheet'; csv: string; fileName: string }
  | { kind: 'reply'; message: string };

const isSheet = (attachment: Attachment) => /text\/csv|application\/vnd\.ms-excel/.test(attachment.mediaType) || /\.csv$/i.test(attachment.fileName ?? '');
const isDocument = (attachment: Attachment) => /^image\/(jpeg|png|webp|gif)$|^application\/pdf$/.test(attachment.mediaType);

// Turns whatever the owner dropped in into text (plus field hints) for the planner, or a sheet to import.
export const readInfeed = async (attachments: Attachment[], ownerText: string, context: CommandContext): Promise<InfeedResult> => {
  const [first] = attachments;
  if (first === undefined) return { kind: 'text', text: ownerText, hints: {} };

  if (isSheet(first)) {
    const csv = Buffer.from(first.dataBase64, 'base64').toString('utf8');
    if (csv.length > MAX_SHEET_BYTES) return { kind: 'reply', message: 'That sheet is over 2 MB. Split it into smaller files, or send it to the team for a bulk import.' };
    return { kind: 'sheet', csv, fileName: first.fileName ?? 'sheet.csv' };
  }
  if (/spreadsheetml|\.xlsx$/i.test(`${first.mediaType} ${first.fileName ?? ''}`)) {
    return { kind: 'reply', message: 'Please save the spreadsheet as CSV (File → Save as → CSV) and attach that.' };
  }
  if (/^audio\//.test(first.mediaType)) {
    // shortcut: no speech-to-text provider is configured; plug a Transcriber in here once Anish picks one.
    return { kind: 'reply', message: "Voice notes aren't set up yet. Please type it, or paste the text." };
  }
  if (!isDocument(first)) return { kind: 'reply', message: 'I can read photos (JPG, PNG), PDFs and CSV sheets.' };

  const reading = await context.engine.readDocument(attachments.filter(isDocument), ownerText || undefined);
  if (reading.status !== 'ok') return { kind: 'reply', message: 'Reading photos and PDFs needs AI, which is switched off. Please type the details instead.' };

  const fields = Object.fromEntries(Object.entries(reading.output.fields).filter((entry): entry is [string, string | number] => entry[1] !== null && entry[1] !== ''));
  const intent = reading.output.documentType === 'business_card' ? 'Add this contact' : reading.output.documentType === 'supplier_quote' ? 'Record this supplier quote' : reading.output.documentType === 'buyer_enquiry' ? 'Log this enquiry' : '';
  return { kind: 'text', text: [ownerText, intent, reading.output.summary].filter(Boolean).join('. '), hints: fields };
};

// Picks the preset whose columns match the sheet best (most mapped columns, fewest errors).
export const planSheetImport = (csv: string, fileName: string): ImportPlan | undefined => {
  const plans = (Object.keys(IMPORT_PRESETS) as ImportPresetName[])
    .map((preset) => {
      try {
        return planImport({ preset, csv, sourceName: fileName });
      } catch {
        return undefined;
      }
    })
    .filter((plan): plan is ImportPlan => plan !== undefined && plan.rowCount > 0)
    .sort((a, b) => Object.keys(b.mappedColumns).length - Object.keys(a.mappedColumns).length || a.issues.filter((issue) => issue.severity === 'error').length - b.issues.filter((issue) => issue.severity === 'error').length);
  return plans[0];
};

export const sheetImportPlan = (csv: string, fileName: string, context: CommandContext): CommandPlan => {
  const plan = planSheetImport(csv, fileName);
  if (plan === undefined || Object.keys(plan.mappedColumns).length < 2) {
    return { kind: 'refuse', message: "I couldn't recognise the columns in that sheet. It needs at least a supplier or company column and a product or price column." };
  }
  const errors = plan.issues.filter((issue) => issue.severity === 'error').length;
  const skipped = plan.issues.filter((issue) => issue.severity === 'excluded').length;
  const mapping = Object.entries(plan.mappedColumns).map(([column, header]) => `"${String(header)}" → ${column}`).join(', ');
  return {
    kind: 'proposal',
    preview: `Import "${fileName}" as ${IMPORT_PRESETS[plan.preset].description.toLowerCase()}: ${plan.companies.length} companies, ${plan.people.length} contacts, ${plan.products.length} products, ${plan.supplierQuotes.length} prices from ${plan.rowCount} rows.${errors > 0 ? ` ${errors} rows have problems and will be skipped.` : ''}${skipped > 0 ? ` ${skipped} rows mention an excluded party and will not be stored.` : ''} Columns: ${mapping}. Nothing already in the CRM is overwritten.`,
    execute: async () => {
      const result = await applyImport(context.gateway, plan, { dryRun: false });
      return { message: `Imported: ${result.companies.created} new companies, ${result.products.created} new products, ${result.supplierQuotes.created} new prices (${result.supplierQuotes.existing} were already there).`, data: result };
    },
  };
};
