import { readQuotePolicySettings } from 'src/logic-functions/read-app-settings';
import type { VendorSettings } from 'src/vendors/actions/vendor-action.types';
import { dateOf, listOf, mapOf, textOf } from 'src/vendors/domain/record-values';

export const readVendorSettings = (environment: Record<string, string | undefined> = process.env): VendorSettings => {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = mapOf(JSON.parse(textOf(environment.CTA_VENDOR_SETTINGS) ?? '{}'));
  } catch {
    parsed = {};
  }
  const fxRatesAsOf = dateOf(parsed.fxRatesAsOf);

  return {
    fxRatesToInr: readQuotePolicySettings(environment).fxRatesToInr,
    ...(fxRatesAsOf === undefined ? {} : { fxRatesAsOf }),
    buyingEntity: textOf(parsed.buyingEntity) ?? 'CTA',
    deliverySites: listOf<unknown>(parsed.deliverySites).flatMap((site) => textOf(site) ?? []),
  };
};
