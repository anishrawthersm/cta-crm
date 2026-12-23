import { AppConnectionAuthFailedError, getConnection, reportConnectionAuthFailure } from 'twenty-sdk/logic-function';

import { createGraphApiClient, GraphApiError, type GraphApiClient } from './graph-api.client';
import { readWhatsappSettings, type WhatsappSettings } from './whatsapp-settings';

type OpenConnection = { settings: WhatsappSettings; graphApi: GraphApiClient };

// Runs the work with the token of one connection, and marks that connection for
// reconnecting when Meta says the token is no longer valid.
export const withWhatsappConnection = async <TResult>(
  connectionId: string,
  work: (connection: OpenConnection) => Promise<TResult>,
): Promise<TResult> => {
  const connection = await getConnection(connectionId);
  if (!connection.accessToken) throw new AppConnectionAuthFailedError(connectionId);

  // The number the connection was made for wins over a setting changed since.
  const settings = readWhatsappSettings();
  const connectedSettings = { ...settings, phoneNumberId: connection.externalAccountId ?? settings.phoneNumberId };

  try {
    return await work({ settings: connectedSettings, graphApi: createGraphApiClient(connectedSettings, connection.accessToken) });
  } catch (error) {
    if (error instanceof GraphApiError && error.isAuthFailure) {
      await reportConnectionAuthFailure({ connectionId, reason: error.message });
    }
    throw error;
  }
};
