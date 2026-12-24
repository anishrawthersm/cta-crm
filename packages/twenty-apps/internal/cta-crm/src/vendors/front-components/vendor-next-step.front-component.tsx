import { useCallback, useEffect, useState } from 'react';
import { defineFrontComponent } from 'twenty-sdk/define';
import { useRecordId } from 'twenty-sdk/front-component';

import type { DeskCompany, DeskRecord } from 'src/vendors/desk/answer-desk-request';
import { VENDOR_UI_IDS } from 'src/vendors/schema/vendor-ui-identifiers';

import { askDesk, Message, openRecord, RecordPanelView, StepForm, styles } from './vendor-ui';

// The same tab sits on every vendor record and on companies; the server says which one this is.
const VendorNextStep = () => {
  const recordId = useRecordId();
  const [loaded, setLoaded] = useState<DeskCompany | DeskRecord>();
  const [error, setError] = useState<string>();
  const [isAdding, setIsAdding] = useState(false);

  const load = useCallback(async () => {
    if (recordId === null) return;
    setError(undefined);
    const answer = await askDesk({ view: 'locate', recordId });
    if (answer.ok) setLoaded(answer.found);
    else setError(answer.message);
  }, [recordId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error !== undefined) return <div style={styles.page}><Message isError>{error}</Message></div>;
  if (loaded === undefined) return <div style={styles.page}><Message>Loading…</Message></div>;
  if (loaded.view === 'company' && loaded.panel === null) {
    const form = loaded.create[0];
    return (
      <div style={styles.page}>
        <h2 style={styles.title}>Not a vendor yet</h2>
        <p style={styles.headline}>Add this company as a vendor to ask for approval, keep its documents and buy from it.</p>
        {isAdding && form !== undefined ? <StepForm form={form} onDone={(result) => openRecord(result.objectName, result.recordId)} onCancel={() => setIsAdding(false)} /> : <p><button type="button" style={styles.mainButton} onClick={() => setIsAdding(true)}>Add as a vendor</button></p>}
      </div>
    );
  }
  return <div style={styles.page}>{loaded.panel !== null && <RecordPanelView key={`${loaded.panel.recordId}:${loaded.panel.version}`} panel={loaded.panel} isEmbedded={loaded.view === 'record'} onChanged={() => void load()} />}</div>;
};

export default defineFrontComponent({
  universalIdentifier: VENDOR_UI_IDS.nextStepComponent,
  name: 'vendor-next-step',
  description: 'What a vendor record needs next: open checks, the steps this person may take, and its history',
  component: VendorNextStep,
});
