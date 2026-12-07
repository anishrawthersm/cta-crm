import { defineObject } from 'twenty-sdk/define';

import {
  currencyField,
  dateField,
  dateTimeField,
  numberField,
  numericField,
  rawJsonField,
  selectField,
  textField,
} from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { INCOTERMS, QUOTATION_STATUSES } from 'src/domain/crm-values';

export default defineObject({
  universalIdentifier: OBJECT_IDS.quotation,
  nameSingular: 'quotation',
  namePlural: 'quotations',
  labelSingular: 'Quotation',
  labelPlural: 'Quotations',
  description: 'Price offer to a buyer; status changes only through guarded transitions',
  icon: 'IconFileInvoice',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.quotation,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.quotation, name: 'name', label: 'Quotation no.', icon: 'IconAbc' }),
    selectField({ universalIdentifier: '35800445-7b05-4f22-9605-62e1ff45b2a2', name: 'status', label: 'Status', icon: 'IconProgress', options: QUOTATION_STATUSES, defaultValue: 'DRAFT' }),
    currencyField({ universalIdentifier: '9640d083-2b1e-4168-9110-2dcdbafb0f11', name: 'pricePerKg', label: 'Price per kg', icon: 'IconCurrencyDollar' }),
    numericField({ universalIdentifier: 'ade50e41-b2bb-4c94-9e8a-a9a3e0d73104', name: 'quantityKg', label: 'Quantity (kg)', icon: 'IconScale' }),
    selectField({ universalIdentifier: '6583151e-7f22-47d4-a87f-943f82a2a54f', name: 'incoterm', label: 'Incoterm', icon: 'IconShip', options: INCOTERMS }),
    textField({ universalIdentifier: 'be3e821f-080d-41b8-a0ce-66099ebe9223', name: 'incotermPlace', label: 'Incoterm place', icon: 'IconMapPin' }),
    numericField({ universalIdentifier: '1dc25c87-572e-4d95-8374-6f9f372d144c', name: 'moqKg', label: 'MOQ (kg)', icon: 'IconScale' }),
    numberField({ universalIdentifier: 'd35ca24f-b166-42d5-bb85-e91caa1083ff', name: 'leadTimeDays', label: 'Lead time (days)', icon: 'IconClock' }),
    dateField({ universalIdentifier: '9ceba7e2-9a99-4b32-a9c6-ca64fb03f3ef', name: 'validUntil', label: 'Valid until', icon: 'IconCalendarDue' }),
    textField({ universalIdentifier: '00f2f85f-8cd7-45da-8712-11e5634b4aac', name: 'paymentTerms', label: 'Payment terms', icon: 'IconCash' }),
    numberField({ universalIdentifier: 'f56b0cc8-f0df-44ce-9522-cf6592d8697f', name: 'revision', label: 'Revision', icon: 'IconVersions', defaultValue: 1 }),
    numberField({ universalIdentifier: '748b8df4-8a12-4073-b625-1195dcf97b18', name: 'stageVersion', label: 'Stage version', icon: 'IconVersions', defaultValue: 1 }),
    numberField({ universalIdentifier: '1d06d5cb-b436-4168-88ee-9583c52fd7a4', name: 'followUpScore', label: 'Follow-up score', icon: 'IconFlame', description: 'Recency × value × tier; higher means chase first' }),
    textField({ universalIdentifier: 'b0d49d98-7541-495e-b045-9468dc9403a2', name: 'followUpReason', label: 'Follow-up reason', icon: 'IconBulb' }),
    dateTimeField({ universalIdentifier: '70e6fd67-76f2-4f7d-ab04-73cab46d49e3', name: 'followUpRankedAt', label: 'Ranked at', icon: 'IconClock' }),
    textField({ universalIdentifier: 'e3750916-f7e3-43c4-9b00-58fcb190240d', name: 'draftBasis', label: 'Draft basis', icon: 'IconCalculator', description: 'How a drafted price was worked out' }),
    textField({ universalIdentifier: '5906d8a2-b2ee-4f57-a39b-09aa62d03ad4', name: 'submittedBy', label: 'Submitted by', icon: 'IconUserUp' }),
    textField({ universalIdentifier: 'f30c253c-4cb5-4ad1-bdf1-3f04cee23cce', name: 'approvedBy', label: 'Approved by', icon: 'IconUserCheck' }),
    textField({ universalIdentifier: '691891d7-cd6d-4b31-97dd-e671393c8e83', name: 'approvedTermsHash', label: 'Approved terms hash', icon: 'IconFingerprint', description: 'Terms the approval covers; any change needs re-approval' }),
    rawJsonField({ universalIdentifier: '019965c9-efa3-4103-878a-4d7c273921cc', name: 'acceptedTerms', label: 'Accepted terms', icon: 'IconLock', description: 'Frozen copy of the terms the buyer accepted' }),
    textField({ universalIdentifier: '832594fd-603f-48e2-893b-cc610ab6d9a8', name: 'acceptedTermsHash', label: 'Accepted terms hash', icon: 'IconFingerprint' }),
    textField({ universalIdentifier: '0b8829f9-8f7c-4f38-86a8-bcfb3561bd26', name: 'lostReason', label: 'Lost reason', icon: 'IconThumbDown' }),
    dateTimeField({ universalIdentifier: 'cb2ecdbd-3872-472f-89f4-a820f912af76', name: 'sentAt', label: 'Sent at', icon: 'IconSend' }),
    dateTimeField({ universalIdentifier: '46702f61-f08a-4f07-90c9-66834c159a8f', name: 'decidedAt', label: 'Decided at', icon: 'IconGavel' }),
  ],
});
