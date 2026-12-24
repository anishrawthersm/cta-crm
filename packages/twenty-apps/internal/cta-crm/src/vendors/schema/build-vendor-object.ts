import { FieldType, OnDeleteAction, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS, defineObject } from 'twenty-sdk/define';

import { booleanField, currencyField, dateField, dateTimeField, filesField, numberField, rawJsonField, selectField, textField } from 'src/constants/field-builders';
import { OBJECT_IDS } from 'src/constants/universal-identifiers';

import { vendorFieldId, vendorObjectId } from './vendor-identifiers';
import {
  SUPPLIER_QUOTE_RELATIONS,
  VENDOR_OBJECT_NAMES,
  VENDOR_SCHEMA,
  vendorObjectFields,
  type VendorFieldSpec,
  type VendorObjectName,
  type VendorRelationSpec,
  type VendorRelationTarget,
} from './vendor-schema';

type ObjectField = NonNullable<Parameters<typeof defineObject>[0]['fields']>[number];

const targetObjectId = (target: VendorRelationTarget) =>
  target === 'company'
    ? STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier
    : target === 'product' || target === 'supplierQuote'
      ? OBJECT_IDS[target]
      : vendorObjectId(target);

export const buildVendorField = (objectName: string, spec: VendorFieldSpec): ObjectField => {
  const common = {
    universalIdentifier: vendorFieldId(objectName, spec.name),
    name: spec.name,
    label: spec.label,
    icon: spec.icon,
    ...(spec.description === undefined ? {} : { description: spec.description }),
  };
  const built = {
    text: () => textField({ ...common, ...(spec.isUnique ? { isUnique: true } : {}) }),
    number: () => numberField({ ...common, ...(typeof spec.defaultValue === 'number' ? { defaultValue: spec.defaultValue } : {}) }),
    money: () => currencyField(common),
    date: () => dateField(common),
    dateTime: () => dateTimeField(common),
    boolean: () => booleanField({ ...common, defaultValue: spec.defaultValue === true }),
    select: () => selectField({ ...common, options: spec.options ?? [], ...(typeof spec.defaultValue === 'string' ? { defaultValue: spec.defaultValue } : {}) }),
    json: () => rawJsonField(common),
    file: () => filesField({ ...common, maxNumberOfValues: 1 }),
  }[spec.kind]();

  return { ...built, ...(spec.isSystem ? { isUIEditable: false } : {}) } as ObjectField;
};

export const buildManyToOne = (objectName: string, relation: VendorRelationSpec): ObjectField =>
  ({
    universalIdentifier: vendorFieldId(objectName, relation.name),
    type: FieldType.RELATION,
    name: relation.name,
    label: relation.label,
    icon: relation.icon,
    isNullable: true,
    relationTargetObjectMetadataUniversalIdentifier: targetObjectId(relation.target),
    relationTargetFieldMetadataUniversalIdentifier: vendorFieldId(relation.target, relation.inverseName),
    universalSettings: { relationType: RelationType.MANY_TO_ONE, onDelete: OnDeleteAction.SET_NULL, joinColumnName: `${relation.name}Id` },
  }) as ObjectField;

const RELATION_SOURCES: readonly { objectName: VendorObjectName | 'supplierQuote'; icon: string; relations: readonly VendorRelationSpec[] }[] = [
  ...VENDOR_OBJECT_NAMES.map((objectName) => ({ objectName, icon: VENDOR_SCHEMA[objectName].icon, relations: VENDOR_SCHEMA[objectName].relations })),
  { objectName: 'supplierQuote', icon: 'IconReceipt', relations: SUPPLIER_QUOTE_RELATIONS },
];

// The "list of …" side on the target of each relation.
export const buildInverseFields = (target: VendorRelationTarget): ObjectField[] =>
  RELATION_SOURCES.flatMap(({ objectName, icon, relations }) =>
    relations
      .filter((relation) => relation.target === target)
      .map(
        (relation) =>
          ({
            universalIdentifier: vendorFieldId(target, relation.inverseName),
            type: FieldType.RELATION,
            name: relation.inverseName,
            label: relation.inverseLabel,
            icon,
            relationTargetObjectMetadataUniversalIdentifier: objectName === 'supplierQuote' ? OBJECT_IDS.supplierQuote : vendorObjectId(objectName),
            relationTargetFieldMetadataUniversalIdentifier: vendorFieldId(objectName, relation.name),
            universalSettings: { relationType: RelationType.ONE_TO_MANY },
          }) as ObjectField,
      ),
  );

export const buildVendorObject = (objectName: VendorObjectName) => {
  const spec = VENDOR_SCHEMA[objectName];

  return {
    universalIdentifier: vendorObjectId(objectName),
    nameSingular: objectName,
    namePlural: spec.plural,
    labelSingular: spec.label,
    labelPlural: spec.labelPlural,
    description: spec.description,
    icon: spec.icon,
    // Records start from an action, which gives them their key, number and first history entry.
    isUICreatable: false,
    labelIdentifierFieldMetadataUniversalIdentifier: vendorFieldId(objectName, 'name'),
    fields: [
      textField({ universalIdentifier: vendorFieldId(objectName, 'name'), name: 'name', label: 'Name', icon: 'IconAbc' }) as ObjectField,
      ...spec.relations.map((relation) => buildManyToOne(objectName, relation)),
      ...vendorObjectFields(objectName).map((fieldSpec) => buildVendorField(objectName, fieldSpec)),
      ...buildInverseFields(objectName),
    ],
  };
};
