import { useCallback, useEffect, useMemo, useState } from 'react';
import { defineFrontComponent } from 'twenty-sdk/define';

import type { ActionForm } from 'src/vendors/desk/action-forms';
import type { DeskHome } from 'src/vendors/desk/answer-desk-request';
import type { RecordPanel } from 'src/vendors/desk/record-panel';
import type { VendorReport } from 'src/vendors/desk/vendor-report';
import type { SupplierMatch } from 'src/vendors/desk/vendor-search';
import { VENDOR_UI_IDS } from 'src/vendors/schema/vendor-ui-identifiers';

import { askDesk, DataTable, Message, openRecord, RecordPanelView, RecordPicker, StepForm, styles, Tag } from './vendor-ui';

type Tab = 'work' | 'new' | 'suppliers' | 'report';
const TABS: [Tab, string][] = [['work', 'To do'], ['new', 'Start something'], ['suppliers', 'Who can supply'], ['report', 'Overview']];

const Work = ({ home, onReload }: { home: DeskHome; onReload: () => void }) => {
  const [isMineOnly, setIsMineOnly] = useState(false);
  const [panel, setPanel] = useState<RecordPanel>();
  const [error, setError] = useState<string>();
  const items = isMineOnly ? home.work.filter((item) => item.role === null || home.roles.includes(item.role)) : home.work;
  const areas = useMemo(() => [...new Set(items.map((item) => item.area))], [items]);

  const open = async (objectName: string, recordId: string) => {
    setError(undefined);
    const answer = await askDesk({ view: 'record', objectName, recordId });
    if (answer.ok) setPanel(answer.panel);
    else setError(answer.message);
  };

  if (panel !== undefined) {
    return (
      <div>
        <p><button type="button" style={styles.button} onClick={() => { setPanel(undefined); onReload(); }}>Back to the list</button></p>
        <RecordPanelView key={`${panel.recordId}:${panel.version}`} panel={panel} isEmbedded={false} onChanged={() => void open(panel.objectName, panel.recordId)} />
      </div>
    );
  }
  const late = items.filter((item) => item.isLate).length;
  return (
    <div>
      <div style={styles.spread}>
        <p style={styles.headline} role="status">{items.length === 0 ? 'Nothing is waiting.' : `${items.length} open${late > 0 ? `, ${late} late` : ''}.`}</p>
        <label style={styles.row}><input type="checkbox" checked={isMineOnly} onChange={(event) => setIsMineOnly(event.target.checked)} /> Only what I can do</label>
      </div>
      {error !== undefined && <Message isError>{error}</Message>}
      {areas.map((area) => (
        <section key={area}>
          <h3 style={styles.heading}>{area}</h3>
          {items.filter((item) => item.area === area).map((item) => (
            <div key={item.key} style={{ ...styles.spread, borderBottom: '1px solid var(--t-border-color-light)', padding: 'var(--t-spacing-2) 0' }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <button type="button" style={styles.linkButton} onClick={() => void open(item.objectName, item.recordId)}>{item.title}</button>
                <div style={{ color: 'var(--t-font-color-secondary)' }}>{item.detail}</div>
              </div>
              {item.dueOn !== null && <Tag label={item.isLate ? `Late since ${item.dueOn}` : `By ${item.dueOn}`} color={item.isLate ? 'red' : 'gray'} />}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
};

const Start = ({ forms }: { forms: ActionForm[] }) => {
  const [form, setForm] = useState<ActionForm>();
  if (form !== undefined) return <StepForm key={form.name} form={form} onDone={(result) => openRecord(result.objectName, result.recordId)} onCancel={() => setForm(undefined)} />;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 'var(--t-spacing-2)', marginTop: 'var(--t-spacing-3)' }}>
      {forms.map((candidate) => (
        <button key={candidate.name} type="button" disabled={candidate.refusal !== undefined} style={{ ...styles.button, textAlign: 'left', padding: 'var(--t-spacing-3)' }} onClick={() => setForm(candidate)}>
          <strong style={{ fontWeight: 'var(--t-font-weight-medium)' }}>{candidate.label}</strong>
          {(candidate.refusal ?? candidate.help) !== undefined && <span style={{ ...styles.hint, display: 'block' }}>{candidate.refusal ?? candidate.help}</span>}
        </button>
      ))}
    </div>
  );
};

const Suppliers = () => {
  const [productId, setProductId] = useState('');
  const [suppliers, setSuppliers] = useState<SupplierMatch[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    setSuppliers(undefined);
    setError(undefined);
    if (productId === '') return;
    void askDesk({ view: 'suppliers', productId }).then((answer) => (answer.ok ? setSuppliers(answer.suppliers) : setError(answer.message)));
  }, [productId]);
  return (
    <div style={{ marginTop: 'var(--t-spacing-3)' }}>
      <div style={{ maxWidth: 420 }}><RecordPicker label="Product" target="product" value={productId} chosen={{}} onPick={setProductId} /></div>
      {error !== undefined && <Message isError>{error}</Message>}
      {productId !== '' && suppliers === undefined && error === undefined && <Message>Looking…</Message>}
      {suppliers?.length === 0 && <p style={styles.headline}>No vendor has quoted or been approved for this product.</p>}
      {suppliers?.map((supplier) => (
        <div key={supplier.vendorId} style={styles.card}>
          <div style={styles.spread}>
            <button type="button" style={styles.linkButton} onClick={() => openRecord('vendor', supplier.vendorId)}>{supplier.vendorName}</button>
            <Tag label={supplier.isUsable ? 'Can be ordered from now' : 'Not usable now'} color={supplier.isUsable ? 'green' : 'red'} />
          </div>
          {!supplier.isUsable && <p style={styles.hint}>{supplier.reasons.join('. ')}</p>}
          <p style={styles.hint}>
            {[supplier.lastPricePerKgInr === null ? 'No rupee price yet' : `₹${supplier.lastPricePerKgInr} per kg, ${supplier.lastQuotedOn ?? 'no date'}`, supplier.score === null ? 'No score yet' : `Score ${supplier.score}`, ...(supplier.capacityKgPerMonth === null ? [] : [`${supplier.capacityKgPerMonth} kg a month`])].join(' · ')}
          </p>
        </div>
      ))}
    </div>
  );
};

const Overview = () => {
  const [report, setReport] = useState<VendorReport>();
  const [error, setError] = useState<string>();
  const [vendorId, setVendorId] = useState('');
  const [csv, setCsv] = useState<{ fileName: string; csv: string; decisions: number }>();
  useEffect(() => {
    void askDesk({ view: 'report' }).then((answer) => (answer.ok ? setReport(answer.report) : setError(answer.message)));
  }, []);
  if (error !== undefined) return <Message isError>{error}</Message>;
  if (report === undefined) return <Message>Loading…</Message>;
  return (
    <div>
      <div style={styles.facts}>{report.counts.map((count) => <div key={count.label}><div style={styles.factLabel}>{count.label}</div><div style={{ fontSize: 'var(--t-font-size-lg)' }}>{count.value}</div></div>)}</div>
      <DataTable title="Products with only one approved vendor" columns={['Product', 'Vendor']} rows={report.singleSource.map((row) => [row.product, row.vendor])} />
      <DataTable title="Spend by vendor, each currency apart" columns={['Vendor', 'Currency', 'Billed', 'Paid', 'Held']} rows={report.spend.map((row) => [row.vendor, row.currency, ...[row.billed, row.paid, row.held].map((value) => value.toLocaleString('en-IN'))])} />
      <DataTable title="Ending in the next three months" columns={['Month', 'Approvals', 'Documents', 'Notice dates']} rows={report.expiring.map((row) => [row.month, String(row.approvals), String(row.documents), String(row.agreements)])} />
      <DataTable title="Active approvals by risk" columns={['Risk', 'Approvals']} rows={report.riskTiers.map((row) => [row.label, String(row.value)])} />
      <h3 style={styles.heading}>History of one vendor</h3>
      <div style={{ maxWidth: 420 }}><RecordPicker label="Vendor" target="vendor" value={vendorId} chosen={{}} onPick={(id) => { setVendorId(id); setCsv(undefined); }} /></div>
      <p><button type="button" style={styles.button} disabled={vendorId === ''} onClick={() => void askDesk({ view: 'history', vendorId }).then((answer) => (answer.ok ? setCsv(answer.file) : setError(answer.message)))}>Make the list</button></p>
      {csv !== undefined && <><Message>{`${csv.decisions} steps. Copy this into a file named ${csv.fileName}.`}</Message><textarea readOnly aria-label="History as CSV" style={{ ...styles.input, minHeight: 200 }} value={csv.csv} /></>}
    </div>
  );
};

const VendorDesk = () => {
  const [tab, setTab] = useState<Tab>('work');
  const [home, setHome] = useState<DeskHome>();
  const [error, setError] = useState<string>();
  const load = useCallback(async () => {
    const answer = await askDesk({ view: 'home' });
    if (answer.ok) setHome(answer);
    else setError(answer.message);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div style={styles.page}>
      <div style={{ maxWidth: 1080, margin: '0 auto' }}>
        <h1 style={styles.title}>Vendor desk</h1>
        <div role="tablist" aria-label="Vendor desk" style={{ ...styles.row, marginTop: 'var(--t-spacing-3)' }}>
          {TABS.map(([name, label]) => <button key={name} type="button" role="tab" aria-selected={tab === name} style={tab === name ? styles.mainButton : styles.button} onClick={() => { setTab(name); if (name === 'work') void load(); }}>{label}</button>)}
        </div>
        {home !== undefined && home.missingRoles.length > 0 && <Message isError>{`Not set up yet: ${home.missingRoles.join(', ')}. Until then the steps that need them stay closed.`}</Message>}
        {error !== undefined ? <Message isError>{error}</Message> : home === undefined ? <Message>Loading…</Message> : tab === 'work' ? <Work home={home} onReload={() => void load()} /> : tab === 'new' ? <Start forms={home.create} /> : tab === 'suppliers' ? <Suppliers /> : <Overview />}
      </div>
    </div>
  );
};

export default defineFrontComponent({
  universalIdentifier: VENDOR_UI_IDS.deskComponent,
  name: 'vendor-desk',
  description: 'Open vendor work, new steps, who can supply a product, and an overview',
  component: VendorDesk,
});
