import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, rawJsonField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { COMMAND_RISKS, COMMAND_STATUSES } from 'src/domain/crm-values';

// Every owner command: the words, what the CRM proposed, who confirmed, what ran (ADR 0009).
export default defineObject({
  universalIdentifier: OBJECT_IDS.commandLog,
  nameSingular: 'commandLog',
  namePlural: 'commandLogs',
  labelSingular: 'Command',
  labelPlural: 'Commands',
  description: 'Plain-language commands given to the CRM, with preview, confirmation and result',
  icon: 'IconMessageCircleBolt',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.commandLog,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.commandLog, name: 'name', label: 'What was asked', icon: 'IconAbc' }),
    selectField({ universalIdentifier: 'b8e666d4-b89c-49b1-a742-14e58caac6ea', name: 'status', label: 'Status', icon: 'IconProgress', options: COMMAND_STATUSES }),
    textField({ universalIdentifier: '27dbd3cb-a2f2-4de0-a99e-3bd026b04e58', name: 'command', label: 'Command', icon: 'IconTerminal' }),
    rawJsonField({ universalIdentifier: '1a2af94d-beb9-42b1-bfe3-41f25cdce6dc', name: 'commandArguments', label: 'Arguments', icon: 'IconBraces' }),
    selectField({ universalIdentifier: '87945013-510e-4a26-9696-f0703cbbf66d', name: 'risk', label: 'Risk', icon: 'IconShieldHalf', options: COMMAND_RISKS }),
    textField({ universalIdentifier: '4785ab6c-fdaf-4e4a-85fd-db866d6f7876', name: 'preview', label: 'Preview / reply', icon: 'IconEye' }),
    textField({ universalIdentifier: 'a1c2b467-8842-4101-ace9-9033e4958651', name: 'actor', label: 'Asked by', icon: 'IconUser' }),
    textField({ universalIdentifier: 'cd9da540-9ab2-4da2-bcb4-c959dff0bf0c', name: 'planner', label: 'Understood by', icon: 'IconBrain', description: 'ai:<model> or rules' }),
    textField({ universalIdentifier: '39b57f22-85fd-4911-8dce-8ed815132a44', name: 'model', label: 'AI run', icon: 'IconCpu', description: 'Gateway run ID and prompt version; cost is in the AI usage ledger' }),
    dateTimeField({ universalIdentifier: 'ec60241f-fa85-4e4a-b63e-dbaea3004fac', name: 'expiresAt', label: 'Proposal expires', icon: 'IconHourglass' }),
    rawJsonField({ universalIdentifier: '8fae7e8e-884d-4fad-86ad-b3f153701ebf', name: 'undo', label: 'Undo', icon: 'IconArrowBackUp' }),
    rawJsonField({ universalIdentifier: 'dc149d1f-fa70-4aea-8811-ac2d0aebb083', name: 'conversation', label: 'Conversation', icon: 'IconMessages' }),
    rawJsonField({ universalIdentifier: '1fc311a4-7012-4a0a-be3b-38cfb0d82f7a', name: 'approvalBinding', label: 'Approval binding', icon: 'IconLock', description: 'Hash of the previewed arguments, the record revision and the expiry; a yes must match all three' }),
  ],
});
