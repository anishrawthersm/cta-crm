import {
  type definePageLayoutTab,
  getSystemRecordPageLayoutUniversalIdentifier,
  NavigationMenuItemType,
  PageLayoutTabLayoutMode,
  STANDARD_PAGE_LAYOUT_UNIVERSAL_IDENTIFIERS,
  ViewFilterOperand,
  ViewSortDirection,
} from 'twenty-sdk/define';

import { APPLICATION_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

import {
  vendorFieldId,
  vendorIdentifier,
  vendorObjectId,
} from './vendor-identifiers';
import { VENDOR_SCHEMA, type VendorObjectName } from './vendor-schema';
import {
  menuItemId,
  nextStepTabId,
  nextStepWidgetId,
  VENDOR_UI_IDS,
  vendorViewId,
} from './vendor-ui-identifiers';

const FIRST_TAB = 5;
const LAST_TAB = 1000;

type PageLayoutTabConfig = Parameters<typeof definePageLayoutTab>[0];

export const buildNextStepTab = (
  objectName: VendorObjectName | 'company',
): PageLayoutTabConfig => ({
  universalIdentifier: nextStepTabId(objectName),
  pageLayoutUniversalIdentifier:
    objectName === 'company'
      ? STANDARD_PAGE_LAYOUT_UNIVERSAL_IDENTIFIERS.companyRecordPage
          .universalIdentifier
      : getSystemRecordPageLayoutUniversalIdentifier({
          objectMetadataApplicationUniversalIdentifier:
            APPLICATION_UNIVERSAL_IDENTIFIER,
          objectUniversalIdentifier: vendorObjectId(objectName),
        }),
  title: objectName === 'company' ? 'Vendor' : 'Next step',
  position: objectName === 'company' ? LAST_TAB : FIRST_TAB,
  icon: objectName === 'company' ? 'IconBuildingStore' : 'IconChecklist',
  layoutMode: PageLayoutTabLayoutMode.VERTICAL_LIST,
  widgets: [
    {
      universalIdentifier: nextStepWidgetId(objectName),
      title: 'Next step',
      type: 'FRONT_COMPONENT',
      heightBehavior: 'TAB_VIEWPORT',
      configuration: {
        configurationType: 'FRONT_COMPONENT',
        frontComponentUniversalIdentifier: VENDOR_UI_IDS.nextStepComponent,
      },
    },
  ],
});

export const buildVendorMenuItem = (
  objectName: VendorObjectName,
  position: number,
) => ({
  universalIdentifier: menuItemId(objectName),
  position,
  type: NavigationMenuItemType.OBJECT,
  targetObjectUniversalIdentifier: vendorObjectId(objectName),
  folderUniversalIdentifier: VENDOR_UI_IDS.menuFolder,
});

export const buildVendorView = (input: {
  name: string;
  objectName: VendorObjectName;
  fields: readonly string[];
  statusField?: string;
  statuses: readonly string[];
  sortBy?: string;
  position: number;
}) => {
  const { name, objectName, fields, statuses, sortBy, position } = input;
  const key = `${objectName}:${name}`;
  return {
    universalIdentifier: vendorViewId(key),
    name,
    objectUniversalIdentifier: vendorObjectId(objectName),
    icon: VENDOR_SCHEMA[objectName].icon,
    position,
    fields: ['name', ...fields].map((field, index) => ({
      universalIdentifier: vendorIdentifier(`view-field:${key}:${field}`),
      fieldMetadataUniversalIdentifier: vendorFieldId(objectName, field),
      position: index,
      isVisible: true,
      size: index === 0 ? 280 : 150,
    })),
    filters: [
      {
        universalIdentifier: vendorIdentifier(`view-filter:${key}`),
        fieldMetadataUniversalIdentifier: vendorFieldId(
          objectName,
          input.statusField ?? 'status',
        ),
        operand: ViewFilterOperand.IS,
        value: [...statuses],
      },
    ],
    ...(sortBy === undefined
      ? {}
      : {
          sorts: [
            {
              universalIdentifier: vendorIdentifier(`view-sort:${key}`),
              fieldMetadataUniversalIdentifier: vendorFieldId(
                objectName,
                sortBy,
              ),
              direction: ViewSortDirection.ASC,
            },
          ],
        }),
  };
};
