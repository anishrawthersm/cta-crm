import { type CSSProperties, useEffect, useState } from 'react';
import { RestApiClient } from 'twenty-client-sdk/rest';
import { defineFrontComponent } from 'twenty-sdk/define';

import type { CommandReply } from 'src/command/run-command';
import { COMMAND_UI_IDS } from 'src/constants/universal-identifiers';
import type { HealthResult, HealthStatus } from 'src/health/health-checks';

const theme = {
  spacing1: 'var(--t-spacing-1)',
  spacing2: 'var(--t-spacing-2)',
  spacing3: 'var(--t-spacing-3)',
  spacing4: 'var(--t-spacing-4)',
  bgPrimary: 'var(--t-background-primary)',
  bgSecondary: 'var(--t-background-secondary)',
  borderLight: 'var(--t-border-color-light)',
  borderMedium: 'var(--t-border-color-medium)',
  radiusSm: 'var(--t-border-radius-sm)',
  fontPrimary: 'var(--t-font-color-primary)',
  fontSecondary: 'var(--t-font-color-secondary)',
  fontTertiary: 'var(--t-font-color-tertiary)',
  fontFamily: 'var(--t-font-family)',
  sizeXs: 'var(--t-font-size-xs)',
  sizeSm: 'var(--t-font-size-sm)',
  sizeMd: 'var(--t-font-size-md)',
  weightSemiBold: 'var(--t-font-weight-semi-bold)',
  green: 'var(--t-color-green)',
  orange: 'var(--t-color-orange)',
  red: 'var(--t-color-red)',
  gray: 'var(--t-color-gray)',
};

type Check = { key: string; label: string; screenPath: string; sampleCommand: string };
type HealthResponse = { checks: Check[]; results: HealthResult[] };

const LIGHT: Record<HealthStatus, { color: string; label: string }> = {
  ok: { color: theme.green, label: 'Working' },
  warn: { color: theme.orange, label: 'Needs attention' },
  fail: { color: theme.red, label: 'Not working' },
  off: { color: theme.gray, label: 'Switched off' },
};

const styles: Record<string, CSSProperties> = {
  panel: { fontFamily: theme.fontFamily, fontSize: theme.sizeSm, color: theme.fontPrimary, background: theme.bgPrimary, height: '100%', overflowY: 'auto', boxSizing: 'border-box' },
  header: { padding: theme.spacing4, borderBottom: `1px solid ${theme.borderLight}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: theme.spacing2 },
  title: { fontSize: theme.sizeMd, fontWeight: theme.weightSemiBold, margin: 0 },
  hint: { fontSize: theme.sizeXs, color: theme.fontTertiary, margin: `${theme.spacing1} 0 0` },
  row: { padding: `${theme.spacing3} ${theme.spacing4}`, borderBottom: `1px solid ${theme.borderLight}`, display: 'flex', flexDirection: 'column', gap: theme.spacing1 },
  line: { display: 'flex', alignItems: 'center', gap: theme.spacing2 },
  dot: { width: 10, height: 10, borderRadius: '50%', flexShrink: 0 },
  label: { fontWeight: theme.weightSemiBold, flex: 1 },
  meta: { fontSize: theme.sizeXs, color: theme.fontTertiary },
  message: { color: theme.fontSecondary, whiteSpace: 'pre-wrap' },
  actions: { display: 'flex', gap: theme.spacing2, flexWrap: 'wrap', marginTop: theme.spacing1 },
  button: { border: `1px solid ${theme.borderMedium}`, background: theme.bgPrimary, color: theme.fontPrimary, borderRadius: theme.radiusSm, padding: `${theme.spacing1} ${theme.spacing3}`, fontFamily: theme.fontFamily, fontSize: theme.sizeXs, cursor: 'pointer', textDecoration: 'none' },
  answer: { background: theme.bgSecondary, border: `1px solid ${theme.borderLight}`, borderRadius: theme.radiusSm, padding: theme.spacing2, whiteSpace: 'pre-wrap', marginTop: theme.spacing1 },
};

// One row per CRM function: status light, last check, "Run check", "Try it" and a link to its screen.
const CrmHealth = () => {
  const [checks, setChecks] = useState<Check[]>([]);
  const [results, setResults] = useState<Record<string, HealthResult>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | undefined>('all');

  const run = async (check?: string) => {
    setBusy(check ?? 'all');
    try {
      const response = await new RestApiClient().post<HealthResponse>('/s/health', check ? { check } : {});
      setChecks(response.checks);
      setResults((current) => ({ ...current, ...Object.fromEntries(response.results.map((result) => [result.key, result])) }));
    } finally {
      setBusy(undefined);
    }
  };

  const tryIt = async (check: Check) => {
    setBusy(`try:${check.key}`);
    try {
      const reply = await new RestApiClient().post<CommandReply>('/s/command', { text: check.sampleCommand });
      setAnswers((current) => ({ ...current, [check.key]: `"${check.sampleCommand}"\n→ ${reply.message}` }));
    } finally {
      setBusy(undefined);
    }
  };

  useEffect(() => {
    void run();
  }, []);

  return (
    <div style={styles.panel}>
      <div style={styles.header}>
        <div>
          <h2 style={styles.title}>CRM health and demo</h2>
          <p style={styles.hint}>Every check only reads data or tests sample input. Nothing is sent or changed.</p>
        </div>
        <button type="button" style={styles.button} disabled={busy !== undefined} onClick={() => void run()}>{busy === 'all' ? 'Checking…' : 'Run all checks'}</button>
      </div>
      {checks.map((check) => {
        const result = results[check.key];
        const light = LIGHT[result?.status ?? 'off'];
        return (
          <div key={check.key} style={styles.row}>
            <div style={styles.line}>
              <span style={{ ...styles.dot, background: result ? light.color : theme.gray }} aria-label={result ? light.label : 'Not checked yet'} role="img" />
              <span style={styles.label}>{check.label}</span>
              <span style={styles.meta}>{result ? `${light.label} · ${new Date(result.checkedAt).toLocaleTimeString()}` : 'Not checked yet'}</span>
            </div>
            {result && <div style={styles.message}>{result.message}</div>}
            <div style={styles.actions}>
              <button type="button" style={styles.button} disabled={busy !== undefined} onClick={() => void run(check.key)}>{busy === check.key ? 'Checking…' : 'Run check'}</button>
              <button type="button" style={styles.button} disabled={busy !== undefined} onClick={() => void tryIt(check)}>{busy === `try:${check.key}` ? 'Asking…' : `Try it: "${check.sampleCommand}"`}</button>
              <a style={styles.button} href={check.screenPath} target="_top">Open screen</a>
            </div>
            {answers[check.key] && <div style={styles.answer}>{answers[check.key]}</div>}
          </div>
        );
      })}
    </div>
  );
};

export default defineFrontComponent({
  universalIdentifier: COMMAND_UI_IDS.healthFrontComponent,
  name: 'crm-health',
  description: 'One row per CRM function with a status light, a safe self-test and a sample command',
  component: CrmHealth,
});
