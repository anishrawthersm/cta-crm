import { vendorIdentifier } from './vendor-identifiers';

export const VENDOR_UI_IDS = {
  deskComponent: vendorIdentifier('ui:desk-component'),
  nextStepComponent: vendorIdentifier('ui:next-step-component'),
  deskPage: vendorIdentifier('ui:desk-page'),
  deskCommand: vendorIdentifier('ui:desk-command'),
  menuFolder: vendorIdentifier('ui:menu-folder'),
} as const;

export const menuItemId = (name: string) => vendorIdentifier(`ui:menu:${name}`);
export const nextStepTabId = (objectName: string) => vendorIdentifier(`ui:next-step-tab:${objectName}`);
export const nextStepWidgetId = (objectName: string) => vendorIdentifier(`ui:next-step-widget:${objectName}`);
export const vendorViewId = (name: string) => vendorIdentifier(`view:${name}`);
