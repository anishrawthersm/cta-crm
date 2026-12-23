import { createHash } from 'node:crypto';

import { RestApiClient } from 'twenty-client-sdk/rest';

import { toDigits } from './whatsapp-settings';

type StoredPhones = {
  primaryPhoneNumber?: string | null;
  primaryPhoneCallingCode?: string | null;
  additionalPhones?: { number?: string; callingCode?: string }[] | null;
} | null;
type PersonPhones = { id: string; phones: StoredPhones; whatsappNumber: StoredPhones };

export type PersonDirectory = {
  findOrCreateByPhone(phoneDigits: string, displayName: string | undefined): Promise<string>;
  findWhatsappPhone(personId: string): Promise<string | undefined>;
  createTask(title: string, body: string): Promise<void>;
};

const PHONES_SELECTION = '{ primaryPhoneNumber primaryPhoneCallingCode additionalPhones }';
const MAX_CALLING_CODE_DIGITS = 3;

const digitsOf = (phones: StoredPhones): string[] =>
  [
    { number: phones?.primaryPhoneNumber, callingCode: phones?.primaryPhoneCallingCode },
    ...(phones?.additionalPhones ?? []),
  ]
    .filter(({ number }) => toDigits(number) !== '')
    .map(({ number, callingCode }) => toDigits(callingCode) + toDigits(number));

// Twenty stores the calling code apart from the number, and its length is not known from the digits.
const storedNumberCandidates = (digits: string) =>
  Array.from({ length: MAX_CALLING_CODE_DIGITS + 1 }, (_, length) => digits.slice(length));

const personIdFor = (digits: string) => {
  const hash = createHash('sha256').update(`cta-whatsapp-person:${digits}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};

export const createPersonDirectory = (client: RestApiClient = new RestApiClient()): PersonDirectory => {
  const execute = async <TData>(query: string, variables: Record<string, unknown>): Promise<TData> => {
    const { data, errors } = await client.post<{ data?: TData; errors?: { message: string }[] }>('/graphql', { query, variables });
    if (errors?.length || data === undefined) throw new Error(errors?.map(({ message }) => message).join('; ') ?? 'The CRM returned no data');
    return data;
  };

  const findByPhone = async (digits: string): Promise<string | undefined> => {
    const candidates = storedNumberCandidates(digits);
    const filter = {
      or: ['phones', 'whatsappNumber'].flatMap((field) => [
        { [field]: { primaryPhoneNumber: { in: candidates } } },
        ...candidates.map((candidate) => ({ [field]: { additionalPhones: { like: `%"${candidate}"%` } } })),
      ]),
    };
    const { people } = await execute<{ people: { edges: { node: PersonPhones }[] } }>(
      `query PeopleByPhone($filter: PersonFilterInput) { people(filter: $filter, first: 50, orderBy: [{ createdAt: AscNullsLast }]) { edges { node { id phones ${PHONES_SELECTION} whatsappNumber ${PHONES_SELECTION} } } } }`,
      { filter },
    );
    return people.edges.find(({ node }) => [...digitsOf(node.phones), ...digitsOf(node.whatsappNumber)].includes(digits))?.node.id;
  };

  return {
    findOrCreateByPhone: async (digits, displayName) => {
      const existingId = await findByPhone(digits);
      if (existingId !== undefined) return existingId;

      const [firstName = '', ...lastNames] = (displayName?.trim() || `+${digits}`).split(/\s+/);
      try {
        // The ID comes from the number, so two first messages arriving together create one person.
        const { createPerson } = await execute<{ createPerson: { id: string } }>(
          'mutation CreatePerson($data: PersonCreateInput!) { createPerson(data: $data) { id } }',
          { data: { id: personIdFor(digits), name: { firstName, lastName: lastNames.join(' ') }, phones: { primaryPhoneNumber: `+${digits}` } } },
        );
        return createPerson.id;
      } catch (error) {
        const concurrentId = await findByPhone(digits);
        if (concurrentId !== undefined) return concurrentId;
        throw error;
      }
    },
    findWhatsappPhone: async (personId) => {
      const { person } = await execute<{ person: PersonPhones | null }>(
        `query PersonPhones($id: UUID!) { person(filter: { id: { eq: $id } }) { id phones ${PHONES_SELECTION} whatsappNumber ${PHONES_SELECTION} } }`,
        { id: personId },
      );
      const phones = person?.whatsappNumber?.primaryPhoneNumber ? person.whatsappNumber : person?.phones;
      return phones?.primaryPhoneNumber && phones.primaryPhoneCallingCode ? digitsOf(phones)[0] : undefined;
    },
    createTask: async (title, body) => {
      await execute('mutation CreateTask($data: TaskCreateInput!) { createTask(data: $data) { id } }', {
        data: { title, status: 'TODO', bodyV2: { markdown: body } },
      });
    },
  };
};
