import { z } from 'zod';

// Spec R-7-4 and R-2.1-5: the owner's run-time send controls, kept as one settings document
// that is saved as immutable numbered versions. Environment switches stay where they are.

export const PAUSE_CHANNELS = ['email', 'whatsapp', 'sms', 'telegram', 'wechat'] as const;
export type PauseChannel = (typeof PAUSE_CHANNELS)[number];

export const PAUSE_SCOPES = ['workspace', 'channel', 'sender', 'campaign'] as const;
export type PauseScope = (typeof PAUSE_SCOPES)[number];

// Waiting sends are looked at again this often while a pause stands; a resume releases them at once.
export const PAUSE_RECHECK_MS = 5 * 60_000;

const actorSchema = z.string().trim().min(1).max(200);
const reasonSchema = z.string().trim().min(1).max(500);

const pauseTargetSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('workspace'), target: z.null().optional().transform(() => null) }),
  z.object({ scope: z.literal('channel'), target: z.enum(PAUSE_CHANNELS) }),
  // An email address, or a connection id for a WhatsApp or SMS number.
  z.object({ scope: z.literal('sender'), target: z.union([z.email().max(254).transform((value) => value.toLowerCase()), z.uuid()]) }),
  z.object({ scope: z.literal('campaign'), target: z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/) }),
]);

export type PauseTarget = z.output<typeof pauseTargetSchema>;

export const pauseSchema = z.intersection(pauseTargetSchema, z.object({ reason: reasonSchema, by: actorSchema, at: z.iso.datetime({ offset: true }) }));
export type Pause = z.output<typeof pauseSchema>;

export const pauseRequestSchema = z.intersection(pauseTargetSchema, z.object({ reason: reasonSchema, actor: actorSchema }));
export const resumeRequestSchema = z.intersection(pauseTargetSchema, z.object({ reason: reasonSchema.optional(), actor: actorSchema }));

export const operatorSettingsSchema = z.object({
  pauses: z.array(pauseSchema).max(200),
  // Can only lower the CTA_EMAIL_DAILY_EXTERNAL_CAP environment cap, never lift it.
  emailDailyExternalCap: z.number().int().min(0).max(10_000).nullable(),
});
export type OperatorSettings = z.output<typeof operatorSettingsSchema>;

// The settings an owner may change through a preview; pauses have their own immediate commands.
export const settingsChangeSchema = z.object({ emailDailyExternalCap: z.number().int().min(0).max(10_000).nullable().optional() }).strict();
export type SettingsChange = z.output<typeof settingsChangeSchema>;

export const DEFAULT_OPERATOR_SETTINGS: OperatorSettings = { pauses: [], emailDailyExternalCap: null };

const sameTarget = (left: PauseTarget, right: PauseTarget) => left.scope === right.scope && (left.target ?? null) === (right.target ?? null);

export const describePause = (pause: PauseTarget) => (pause.scope === 'workspace' ? 'workspace' : `${pause.scope}:${pause.target}`);

// A repeated pause keeps the first one's who, when and reason.
export const applyPause = (settings: OperatorSettings, pause: Pause): OperatorSettings =>
  settings.pauses.some((existing) => sameTarget(existing, pause)) ? settings : { ...settings, pauses: [...settings.pauses, pause] };

export const applyResume = (settings: OperatorSettings, target: PauseTarget): OperatorSettings => ({
  ...settings,
  pauses: settings.pauses.filter((existing) => !sameTarget(existing, target)),
});

export const applySettingsChange = (settings: OperatorSettings, change: SettingsChange): OperatorSettings => ({
  ...settings,
  ...(change.emailDailyExternalCap === undefined ? {} : { emailDailyExternalCap: change.emailDailyExternalCap }),
});

export type SendIdentity = { channel: PauseChannel; fromAddress?: string | undefined; connectionId: string; campaignId?: string | null | undefined };

// Workspace first, then channel, sender and campaign, so the reason names the widest pause.
export const findBlockingPause = (settings: OperatorSettings, send: SendIdentity): Pause | undefined => {
  const from = send.fromAddress?.trim().toLowerCase();
  const matches = (pause: Pause) => {
    switch (pause.scope) {
      case 'workspace': return true;
      case 'channel': return pause.target === send.channel;
      case 'sender': return pause.target === from || pause.target === send.connectionId;
      case 'campaign': return send.campaignId !== undefined && send.campaignId !== null && pause.target === send.campaignId;
    }
  };
  return PAUSE_SCOPES.map((scope) => settings.pauses.find((pause) => pause.scope === scope && matches(pause))).find((pause) => pause !== undefined);
};

export const pauseReason = (pause: Pause) => `paused_${pause.scope}`;

export const effectiveEmailCap = (environmentCap: number, settings: OperatorSettings) =>
  settings.emailDailyExternalCap === null ? environmentCap : Math.min(environmentCap, settings.emailDailyExternalCap);

export type SettingsDiffLine = { path: string; from: unknown; to: unknown };

// Old and new values side by side; pauses are keyed by what they stop.
export const diffSettings = (before: OperatorSettings, after: OperatorSettings): SettingsDiffLine[] => {
  const lines: SettingsDiffLine[] = [];
  if (before.emailDailyExternalCap !== after.emailDailyExternalCap) {
    lines.push({ path: 'emailDailyExternalCap', from: before.emailDailyExternalCap, to: after.emailDailyExternalCap });
  }
  const keyed = (settings: OperatorSettings) => new Map(settings.pauses.map((pause) => [describePause(pause), pause]));
  const old = keyed(before);
  const next = keyed(after);
  for (const [key, pause] of old) if (!next.has(key)) lines.push({ path: `pauses.${key}`, from: { reason: pause.reason, by: pause.by, at: pause.at }, to: null });
  for (const [key, pause] of next) if (!old.has(key)) lines.push({ path: `pauses.${key}`, from: null, to: { reason: pause.reason, by: pause.by, at: pause.at } });
  return lines;
};
