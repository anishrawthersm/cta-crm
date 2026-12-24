import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { RestApiClient } from 'twenty-client-sdk/rest';
import { AppPath, enqueueSnackbar, navigate } from 'twenty-sdk/front-component';

import type { CommandFailure } from 'src/domain/command-result';
import type { VendorActionResult } from 'src/vendors/actions/vendor-action.types';
import type { ActionForm, FormField } from 'src/vendors/desk/action-forms';
import type { DeskAnswer, DeskRequest } from 'src/vendors/desk/answer-desk-request';
import type { PanelTable, RecordPanel } from 'src/vendors/desk/record-panel';
import type { PickOption } from 'src/vendors/desk/vendor-search';

const space = (size: number) => `var(--t-spacing-${size})`;
const border = '1px solid var(--t-border-color-medium)';
const fontFamily = 'var(--t-font-family)';
const COLORS: Record<string, string> = { gray: 'var(--t-color-gray)', green: 'var(--t-color-green)', turquoise: 'var(--t-color-turquoise)', blue: 'var(--t-color-blue)', sky: 'var(--t-color-sky)', yellow: 'var(--t-color-orange)', orange: 'var(--t-color-orange)', red: 'var(--t-color-red)', purple: 'var(--t-color-purple)' };

export const styles: Record<string, CSSProperties> = {
  page: { fontFamily, fontSize: 'var(--t-font-size-sm)', color: 'var(--t-font-color-primary)', background: 'var(--t-background-primary)', height: '100%', overflowY: 'auto', boxSizing: 'border-box', padding: space(4) },
  title: { fontSize: 'var(--t-font-size-lg)', fontWeight: 'var(--t-font-weight-semi-bold)', margin: 0 },
  heading: { fontSize: 'var(--t-font-size-md)', fontWeight: 'var(--t-font-weight-semi-bold)', margin: `${space(5)} 0 ${space(2)}` },
  hint: { color: 'var(--t-font-color-tertiary)', fontSize: 'var(--t-font-size-xs)', margin: `${space(1)} 0 0` },
  headline: { fontSize: 'var(--t-font-size-md)', margin: `${space(2)} 0 0`, lineHeight: 1.5 },
  row: { display: 'flex', gap: space(2), alignItems: 'center', flexWrap: 'wrap' },
  spread: { display: 'flex', gap: space(2), alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  card: { border: '1px solid var(--t-border-color-light)', borderRadius: 'var(--t-border-radius-md)', background: 'var(--t-background-secondary)', padding: space(3), marginTop: space(2) },
  button: { border, background: 'var(--t-background-primary)', color: 'var(--t-font-color-primary)', borderRadius: 'var(--t-border-radius-sm)', padding: `${space(1)} ${space(3)}`, minHeight: 32, fontFamily, fontSize: 'var(--t-font-size-sm)', cursor: 'pointer' },
  mainButton: { border: '1px solid var(--t-color-blue)', background: 'var(--t-color-blue)', color: 'var(--t-font-color-inverted)', borderRadius: 'var(--t-border-radius-sm)', padding: `${space(1)} ${space(3)}`, minHeight: 32, fontFamily, fontSize: 'var(--t-font-size-sm)', cursor: 'pointer' },
  linkButton: { border: 'none', background: 'transparent', color: 'var(--t-font-color-primary)', padding: 0, fontFamily, fontSize: 'var(--t-font-size-sm)', cursor: 'pointer', textDecoration: 'underline', textAlign: 'left' },
  input: { width: '100%', boxSizing: 'border-box', border, borderRadius: 'var(--t-border-radius-sm)', background: 'var(--t-background-primary)', color: 'var(--t-font-color-primary)', padding: space(2), fontFamily, fontSize: 'var(--t-font-size-sm)' },
  label: { display: 'flex', flexDirection: 'column', gap: space(1), marginTop: space(3), fontWeight: 'var(--t-font-weight-medium)' },
  error: { color: 'var(--t-color-red)', marginTop: space(3), whiteSpace: 'pre-wrap', lineHeight: 1.5 },
  facts: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: space(3), marginTop: space(4) },
  factLabel: { color: 'var(--t-font-color-tertiary)', fontSize: 'var(--t-font-size-xs)' },
  tableWrap: { overflowX: 'auto' },
  table: { borderCollapse: 'collapse', width: '100%', fontSize: 'var(--t-font-size-sm)' },
  headCell: { textAlign: 'left', color: 'var(--t-font-color-tertiary)', fontWeight: 'var(--t-font-weight-medium)', borderBottom: border, padding: `${space(1)} ${space(3)} ${space(1)} 0`, whiteSpace: 'nowrap' },
  cell: { borderBottom: '1px solid var(--t-border-color-light)', padding: `${space(2)} ${space(3)} ${space(2)} 0`, verticalAlign: 'top' },
};

const UNREACHABLE: CommandFailure = { ok: false, code: 'NOT_FOUND', message: 'The server did not answer. Reload the page to try again.' };

export const askDesk = async <TView extends DeskRequest['view']>(request: Extract<DeskRequest, { view: TView }>): Promise<Extract<DeskAnswer, { view: TView }> | CommandFailure> => {
  try {
    return (await new RestApiClient().post<DeskAnswer>('/s/vendors/desk', request)) as Extract<DeskAnswer, { view: TView }> | CommandFailure;
  } catch {
    return UNREACHABLE;
  }
};

export const openRecord = (objectName: string, recordId: string) => void navigate(AppPath.RecordShowPage, { objectNameSingular: objectName, objectRecordId: recordId });

export const Tag = ({ label, color }: { label: string; color: string }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border, borderRadius: 'var(--t-border-radius-sm)', padding: '1px 8px', fontSize: 'var(--t-font-size-xs)', whiteSpace: 'nowrap' }}>
    <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: COLORS[color] ?? COLORS.gray }} />
    {label}
  </span>
);

export const DataTable = ({ title, columns, rows }: PanelTable) => (
  <section>
    <h3 style={styles.heading}>{title}</h3>
    {rows.length === 0 ? <p style={styles.hint}>None</p> : <div style={styles.tableWrap}>
      <table style={styles.table}>
        <thead><tr>{columns.map((column) => <th key={column} scope="col" style={styles.headCell}>{column}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={`${index}:${row[0]}`}>{row.map((value, column) => <td key={columns[column]} style={styles.cell}>{value}</td>)}</tr>)}</tbody>
      </table>
    </div>}
  </section>
);

export const RecordPicker = ({ label, target, value, chosen, isRequired, onPick }: { label: string; target: string; value: string; chosen: Record<string, string>; isRequired?: boolean; onPick: (id: string) => void }) => {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<PickOption[]>([]);
  const [state, setState] = useState<'loading' | 'ready'>('loading');
  const narrowing = JSON.stringify(Object.fromEntries(['vendorId', 'priceRequestId', 'purchaseOrderId'].map((name) => [name, chosen[name]])));

  useEffect(() => {
    let isCurrent = true;
    setState('loading');
    const timer = setTimeout(() => {
      void askDesk({ view: 'pick', target, query, chosen: JSON.parse(narrowing) as Record<string, string> }).then((answer) => {
        if (!isCurrent) return;
        setOptions(answer.ok ? answer.options : []);
        setState('ready');
      });
    }, 250);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [query, target, narrowing]);

  const isListed = value === '' || options.some((option) => option.id === value);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space(1) }}>
      <input style={styles.input} type="search" value={query} aria-label={`Search ${label}`} placeholder="Type to search" onChange={(event) => setQuery(event.target.value)} />
      <select style={styles.input} value={value} aria-label={label} required={isRequired === true} onChange={(event) => onPick(event.target.value)}>
        <option value="">{state === 'loading' ? 'Looking…' : options.length === 0 ? 'Nothing found' : 'Choose'}</option>
        {!isListed && <option value={value}>Already chosen</option>}
        {options.map((option) => <option key={option.id} value={option.id}>{option.hint === '' ? option.label : `${option.label} (${option.hint})`}</option>)}
      </select>
    </div>
  );
};

const FieldInput = ({ field, values, onChange }: { field: FormField; values: Record<string, string>; onChange: (value: string) => void }) => {
  const value = values[field.name] ?? '';
  if (field.type === 'record') return <RecordPicker label={field.label} target={field.target ?? 'vendor'} value={value} chosen={values} isRequired={field.isRequired} onPick={onChange} />;
  if (field.type === 'longText') return <textarea style={{ ...styles.input, minHeight: 72 }} value={value} onChange={(event) => onChange(event.target.value)} />;
  if (field.type === 'select' || field.type === 'boolean') {
    const options: [string, string][] = field.type === 'boolean' ? [['true', 'Yes'], ['false', 'No']] : (field.options ?? []);
    return (
      <select style={styles.input} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Choose</option>
        {options.map(([option, label]) => <option key={option} value={option}>{label}</option>)}
      </select>
    );
  }
  return (
    <>
      <input style={styles.input} type={field.type === 'date' ? 'date' : 'text'} inputMode={field.type === 'number' ? 'decimal' : undefined} value={value} onChange={(event) => onChange(event.target.value)} />
      {field.suggestions !== undefined && (
        <span style={styles.row}>{field.suggestions.map((suggestion) => <button key={suggestion} type="button" style={styles.button} onClick={() => onChange(suggestion)}>{suggestion}</button>)}</span>
      )}
    </>
  );
};

type StepFormProps = { form: ActionForm; recordId?: string; version?: number; onDone: (result: VendorActionResult) => void; onCancel: () => void };

const newKey = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export const StepForm = ({ form, recordId, version, onDone, onCancel }: StepFormProps) => {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(form.fields.flatMap((field) => (field.value === undefined ? [] : [[field.name, field.value]]))));
  const [error, setError] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  // One key per opened form, so a second press or a retry after a lost answer changes nothing twice.
  const [requestKey, setRequestKey] = useState(newKey);

  const submit = async () => {
    const missing = form.fields.filter((field) => field.isRequired && (values[field.name] ?? '').trim() === '');
    if (missing.length > 0) {
      setError(`Fill in first: ${missing.map((field) => field.label).join(', ')}`);
      return;
    }
    setIsBusy(true);
    setError(undefined);
    try {
      const input = Object.fromEntries(form.fields.flatMap((field) => ((values[field.name] ?? '') === '' ? [] : [[field.name, field.type === 'boolean' ? values[field.name] === 'true' : values[field.name]]])));
      const result = await new RestApiClient().post<({ ok: true } & VendorActionResult) | CommandFailure>('/s/vendors/action', { action: form.name, input, requestKey, ...(recordId === undefined ? {} : { recordId, expectedVersion: version }) });
      if (!result.ok) {
        setError(result.message);
        setRequestKey(newKey());
        return;
      }
      void enqueueSnackbar({ message: result.message, variant: 'success' });
      onDone(result);
    } catch {
      setError('The server did not answer. Press again: nothing is done twice.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div style={styles.card}>
      <strong>{form.label}</strong>
      {form.help !== undefined && <p style={styles.hint}>{form.help}</p>}
      {form.fields.map((field) => (
        <label key={field.name} style={styles.label}>
          <span>{field.label}{field.isRequired ? '' : <span style={styles.factLabel}> (if known)</span>}</span>
          <FieldInput field={field} values={values} onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))} />
          {field.help !== undefined && <span style={{ ...styles.hint, fontWeight: 'normal' }}>{field.help}</span>}
        </label>
      ))}
      {error !== undefined && <p role="alert" style={styles.error}>{error}</p>}
      <div style={{ ...styles.row, marginTop: space(4) }}>
        <button type="button" style={styles.mainButton} disabled={isBusy} onClick={() => void submit()}>{isBusy ? 'Saving…' : form.label}</button>
        <button type="button" style={styles.button} disabled={isBusy} onClick={onCancel}>Cancel</button>
      </div>
      {form.isRisky && <p style={styles.hint}>Recorded in your name with the date and reason.</p>}
    </div>
  );
};

const CHECK_MARK: Record<string, { mark: string; color: string; word: string }> = { ok: { mark: '✓', color: 'var(--t-color-green)', word: 'Met' }, problem: { mark: '✕', color: 'var(--t-color-red)', word: 'Missing' }, note: { mark: '!', color: 'var(--t-color-orange)', word: 'Note' } };

export const RecordPanelView = ({ panel, isEmbedded, onChanged }: { panel: RecordPanel; isEmbedded: boolean; onChanged: () => void }) => {
  const [open, setOpen] = useState<{ form: ActionForm; isFollowUp: boolean }>();
  const mainFirst = (forms: readonly ActionForm[]) => forms.filter((form) => form.refusal === undefined).sort((left, right) => Number(right.name === panel.mainStep) - Number(left.name === panel.mainStep));
  const stepStyle = (form: ActionForm) => (form.name === panel.mainStep ? styles.mainButton : styles.button);
  const allowed = mainFirst(panel.actions);
  const refused = panel.actions.filter((form) => form.refusal !== undefined);
  const followUps = mainFirst(panel.followUps);
  const finish = (result: VendorActionResult) => {
    const wasFollowUp = open?.isFollowUp === true;
    setOpen(undefined);
    if (wasFollowUp) openRecord(result.objectName, result.recordId);
    else onChanged();
  };

  return (
    <div>
      <div style={styles.spread}>
        {!isEmbedded && (
          <div>
            <span style={styles.factLabel}>{panel.kindLabel}</span>
            <h2 style={styles.title}>{panel.title}</h2>
          </div>
        )}
        {panel.status !== null && <Tag label={panel.status.label} color={panel.status.color} />}
      </div>
      <p style={styles.headline} role="status">{panel.headline}</p>

      {open === undefined ? (
        <>
          {allowed.length > 0 && <h3 style={styles.heading}>{panel.mainStep === null ? 'What you can do' : 'Next step'}</h3>}
          <div style={styles.row}>{allowed.map((form) => <button key={form.name} type="button" style={stepStyle(form)} onClick={() => setOpen({ form, isFollowUp: false })}>{form.label}</button>)}</div>
          {followUps.length > 0 && <h3 style={styles.heading}>Start something new</h3>}
          <div style={styles.row}>{followUps.map((form) => <button key={form.name} type="button" style={stepStyle(form)} onClick={() => setOpen({ form, isFollowUp: true })}>{form.label}</button>)}</div>
          {refused.length > 0 && <p style={styles.hint}>{refused.map((form) => `${form.label}: ${form.refusal}`).join('. ')}.</p>}
        </>
      ) : (
        <StepForm key={open.form.name} form={open.form} {...(open.isFollowUp ? {} : { recordId: panel.recordId, version: panel.version })} onDone={finish} onCancel={() => setOpen(undefined)} />
      )}

      <div style={styles.facts}>{panel.facts.map((fact) => <div key={fact.label}><div style={styles.factLabel}>{fact.label}</div><div style={{ overflowWrap: 'anywhere' }}>{fact.value}</div></div>)}</div>

      {panel.checks.length > 0 && (
        <section>
          <h3 style={styles.heading}>Checks</h3>
          {panel.checks.map((check, index) => {
            const mark = CHECK_MARK[check.state] ?? CHECK_MARK.note!;
            return (
              <div key={`${index}:${check.label}`} style={{ display: 'flex', gap: space(2), padding: `${space(1)} 0` }}>
                <span role="img" aria-label={mark.word} style={{ color: mark.color, width: 16, flexShrink: 0, textAlign: 'center' }}>{mark.mark}</span>
                <span><strong style={{ fontWeight: 'var(--t-font-weight-medium)' }}>{check.label}</strong><br /><span style={{ color: 'var(--t-font-color-secondary)' }}>{check.detail}</span></span>
              </div>
            );
          })}
        </section>
      )}
      {panel.tables.map((table) => <DataTable key={table.title} {...table} />)}
      {panel.text !== null && <section><h3 style={styles.heading}>{panel.text.title}</h3><textarea readOnly style={{ ...styles.input, minHeight: 200 }} value={panel.text.body} aria-label={panel.text.title} /></section>}

      {panel.history.length > 0 && <DataTable title="History" columns={['When', 'Who', 'What', 'Reason']} rows={panel.history.map((entry) => [new Date(entry.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }), entry.who, entry.what, entry.reason ?? ''])} />}
      {!isEmbedded && <p style={{ marginTop: space(4) }}><button type="button" style={styles.linkButton} onClick={() => openRecord(panel.objectName, panel.recordId)}>Open the full record</button></p>}
    </div>
  );
};

export const Message = ({ children, isError }: { children: ReactNode; isError?: boolean }) => <p role={isError ? 'alert' : 'status'} style={isError ? styles.error : styles.hint}>{children}</p>;
