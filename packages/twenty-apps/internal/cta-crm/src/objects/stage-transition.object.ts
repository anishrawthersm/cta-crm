import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, numberField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';

// Append-only history written by the transition commands (spec §3 StageTransition).
export default defineObject({
  universalIdentifier: OBJECT_IDS.stageTransition,
  nameSingular: 'stageTransition',
  namePlural: 'stageTransitions',
  labelSingular: 'Stage transition',
  labelPlural: 'Stage transitions',
  description: 'History of guarded status changes on enquiries, quotations and opportunities',
  icon: 'IconHistory',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.stageTransition,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.stageTransition, name: 'name', label: 'Transition', icon: 'IconAbc' }),
    textField({ universalIdentifier: '52930631-84c2-49e0-a984-67e2cff1117a', name: 'objectName', label: 'Object', icon: 'IconCube' }),
    textField({ universalIdentifier: '369a9517-a342-4db9-a457-7682be8003c2', name: 'recordId', label: 'Record ID', icon: 'IconId' }),
    textField({ universalIdentifier: 'd554da03-9d76-460c-8f06-4896f92d1f5a', name: 'fromStage', label: 'From', icon: 'IconArrowLeft' }),
    textField({ universalIdentifier: 'cf4059b8-d25b-4a87-b010-d2b5b9c620b5', name: 'toStage', label: 'To', icon: 'IconArrowRight' }),
    numberField({ universalIdentifier: 'e11db4cd-377d-4bc7-beb2-8574d872277e', name: 'versionBefore', label: 'Version before', icon: 'IconVersions' }),
    textField({ universalIdentifier: '5e18c4d8-59b3-49db-8702-3ff01459d3e5', name: 'rulesVersion', label: 'Rules version', icon: 'IconBook' }),
    textField({ universalIdentifier: 'cbdffa3d-cd3d-432e-aff2-307ecf678955', name: 'actor', label: 'Actor', icon: 'IconUser' }),
    textField({ universalIdentifier: '4d6220a5-9e42-4fa0-8395-4d9f85a494b3', name: 'reason', label: 'Reason', icon: 'IconMessage' }),
    dateTimeField({ universalIdentifier: 'db569dde-17dd-4fa0-a54e-f101cd82915b', name: 'transitionedAt', label: 'At', icon: 'IconClock' }),
  ],
});
