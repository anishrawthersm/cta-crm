import { v5 as uuidV5 } from 'uuid';

import type { VendorObjectName } from './vendor-schema';

const VENDOR_NAMESPACE = '5d2f0f0e-6c0b-4d3e-9d0f-6b1f3a7c2e10';

// Derived from the key, so nothing is kept by hand. Never change a released key: Twenty stores
// data against the identifier it produces.
export const vendorIdentifier = (key: string) => uuidV5(key, VENDOR_NAMESPACE);

export const vendorObjectId = (objectName: VendorObjectName) => vendorIdentifier(`object:${objectName}`);
export const vendorFieldId = (objectName: string, fieldName: string) => vendorIdentifier(`field:${objectName}.${fieldName}`);
