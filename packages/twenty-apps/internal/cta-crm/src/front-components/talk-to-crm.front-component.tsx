import { type CSSProperties, type KeyboardEvent, useState } from 'react';
import { RestApiClient } from 'twenty-client-sdk/rest';
import { defineFrontComponent } from 'twenty-sdk/define';

import type { CommandReply } from 'src/command/run-command';
import { COMMAND_UI_IDS } from 'src/constants/universal-identifiers';

// Theme tokens as CSS variables: the SDK mocks the UI package during manifest extraction.
const theme = {
  spacing1: 'var(--t-spacing-1)',
  spacing2: 'var(--t-spacing-2)',
  spacing3: 'var(--t-spacing-3)',
  spacing4: 'var(--t-spacing-4)',
  bgPrimary: 'var(--t-background-primary)',
  bgSecondary: 'var(--t-background-secondary)',
  bgTertiary: 'var(--t-background-tertiary)',
  borderLight: 'var(--t-border-color-light)',
  borderMedium: 'var(--t-border-color-medium)',
  radiusSm: 'var(--t-border-radius-sm)',
  radiusMd: 'var(--t-border-radius-md)',
  fontPrimary: 'var(--t-font-color-primary)',
  fontSecondary: 'var(--t-font-color-secondary)',
  fontTertiary: 'var(--t-font-color-tertiary)',
  fontInverted: 'var(--t-font-color-inverted)',
  fontFamily: 'var(--t-font-family)',
  sizeXs: 'var(--t-font-size-xs)',
  sizeSm: 'var(--t-font-size-sm)',
  sizeMd: 'var(--t-font-size-md)',
  weightSemiBold: 'var(--t-font-weight-semi-bold)',
  accent: 'var(--t-accent-accent4060)',
  danger: 'var(--t-color-red)',
};

type Turn = { from: 'owner' | 'crm'; text: string; reply?: CommandReply };

const styles: Record<string, CSSProperties> = {
  panel: { fontFamily: theme.fontFamily, fontSize: theme.sizeSm, color: theme.fontPrimary, background: theme.bgPrimary, display: 'flex', flexDirection: 'column', height: '100%', boxSizing: 'border-box' },
  header: { padding: theme.spacing4, borderBottom: `1px solid ${theme.borderLight}` },
  title: { fontSize: theme.sizeMd, fontWeight: theme.weightSemiBold, margin: 0 },
  hint: { fontSize: theme.sizeXs, color: theme.fontTertiary, margin: `${theme.spacing1} 0 0` },
  log: { flex: 1, overflowY: 'auto', padding: theme.spacing4, display: 'flex', flexDirection: 'column', gap: theme.spacing2 },
  owner: { alignSelf: 'flex-end', background: theme.bgTertiary, borderRadius: theme.radiusMd, padding: `${theme.spacing2} ${theme.spacing3}`, maxWidth: '85%', whiteSpace: 'pre-wrap' },
  crm: { alignSelf: 'flex-start', background: theme.bgSecondary, border: `1px solid ${theme.borderLight}`, borderRadius: theme.radiusMd, padding: `${theme.spacing2} ${theme.spacing3}`, maxWidth: '85%', whiteSpace: 'pre-wrap' },
  actions: { display: 'flex', gap: theme.spacing2, marginTop: theme.spacing2, flexWrap: 'wrap' },
  composer: { borderTop: `1px solid ${theme.borderLight}`, padding: theme.spacing3, display: 'flex', flexDirection: 'column', gap: theme.spacing2 },
  input: { width: '100%', boxSizing: 'border-box', minHeight: 56, resize: 'vertical', background: theme.bgSecondary, color: theme.fontPrimary, border: `1px solid ${theme.borderMedium}`, borderRadius: theme.radiusSm, padding: theme.spacing2, fontFamily: theme.fontFamily, fontSize: theme.sizeSm },
  row: { display: 'flex', gap: theme.spacing2, alignItems: 'center', justifyContent: 'space-between' },
  button: { border: `1px solid ${theme.borderMedium}`, background: theme.bgPrimary, color: theme.fontPrimary, borderRadius: theme.radiusSm, padding: `${theme.spacing1} ${theme.spacing3}`, fontFamily: theme.fontFamily, fontSize: theme.sizeSm, cursor: 'pointer' },
  primary: { background: theme.accent, color: theme.fontInverted, borderColor: theme.accent },
  file: { fontSize: theme.sizeXs, color: theme.fontSecondary },
};

const SUGGESTIONS = ['Any new enquiries today?', 'Who should I chase today?', "What's overdue in service?", 'help'];

const readFile = (file: File): Promise<{ mediaType: string; dataBase64: string; fileName: string }> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ mediaType: file.type || (file.name.endsWith('.csv') ? 'text/csv' : 'application/octet-stream'), dataBase64: String(reader.result).split(',')[1] ?? '', fileName: file.name });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

// "Talk to CRM" side panel (ADR 0009): type, paste or attach; previews get Yes / No buttons.
const TalkToCrm = () => {
  const [turns, setTurns] = useState<Turn[]>([{ from: 'crm', text: 'Tell me what happened or what you need, in your own words. I will show you what I am about to do before changing anything.' }]);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | undefined>();
  const [busy, setBusy] = useState(false);

  const send = async (body: Record<string, unknown>, shown: string) => {
    setBusy(true);
    setTurns((current) => [...current, { from: 'owner', text: shown }]);
    try {
      const reply = await new RestApiClient().post<CommandReply>('/s/command', body);
      setTurns((current) => [...current, { from: 'crm', text: reply.message, reply }]);
    } catch {
      setTurns((current) => [...current, { from: 'crm', text: 'I could not reach the CRM just now. Nothing was changed; please try again.' }]);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (busy || (text.trim() === '' && file === undefined)) return;
    const attachments = file === undefined ? [] : [await readFile(file)];
    const shown = [text.trim(), file ? `📎 ${file.name}` : ''].filter(Boolean).join('\n');
    setText('');
    setFile(undefined);
    await send({ text: text.trim(), attachments }, shown);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  const last = turns.at(-1)?.reply;

  return (
    <div style={styles.panel}>
      <div style={styles.header}>
        <h2 style={styles.title}>Talk to CRM</h2>
        <p style={styles.hint}>Ask, record, or attach a photo, PDF or CSV. Say "undo" to remove what was just added.</p>
      </div>
      <div style={styles.log} aria-live="polite">
        {turns.map((turn, index) => (
          <div key={index} style={turn.from === 'owner' ? styles.owner : styles.crm}>
            {turn.text}
            {turn.reply === last && turn.reply?.status === 'proposed' && turn.reply.proposalId && (
              <div style={styles.actions}>
                <button type="button" style={{ ...styles.button, ...styles.primary }} disabled={busy} onClick={() => void send({ confirm: turn.reply?.proposalId, approval: turn.reply?.approval }, 'Yes')}>Yes, go ahead</button>
                <button type="button" style={styles.button} disabled={busy} onClick={() => void send({ cancel: turn.reply?.proposalId }, 'No')}>No</button>
              </div>
            )}
            {turn.reply === last && turn.reply?.options && (
              <div style={styles.actions}>
                {turn.reply.options.map((option) => (
                  <button key={option} type="button" style={styles.button} disabled={busy} onClick={() => void send({ text: option }, option)}>{option}</button>
                ))}
              </div>
            )}
          </div>
        ))}
        {turns.length === 1 && (
          <div style={styles.actions}>
            {SUGGESTIONS.map((suggestion) => (
              <button key={suggestion} type="button" style={styles.button} onClick={() => void send({ text: suggestion }, suggestion)}>{suggestion}</button>
            ))}
          </div>
        )}
      </div>
      <div style={styles.composer}>
        <textarea style={styles.input} value={text} placeholder="e.g. Sami Labs wants 500 kg Ashwagandha 5% CIF Hamburg" aria-label="What do you want to do?" onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} disabled={busy} />
        <div style={styles.row}>
          <label style={styles.file}>
            <input type="file" accept="image/*,application/pdf,.csv,text/csv" onChange={(event) => setFile(event.target.files?.[0])} disabled={busy} /> 
          </label>
          <button type="button" style={{ ...styles.button, ...styles.primary }} onClick={() => void submit()} disabled={busy}>{busy ? 'Working…' : 'Send'}</button>
        </div>
      </div>
    </div>
  );
};

export default defineFrontComponent({
  universalIdentifier: COMMAND_UI_IDS.talkToCrmFrontComponent,
  name: 'talk-to-crm',
  description: 'Plain-language command panel for the CTA CRM',
  component: TalkToCrm,
});
