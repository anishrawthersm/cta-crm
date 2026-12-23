// Stable universal identifiers. Never change a value once released: Twenty keys metadata on them.
export const APPLICATION_UNIVERSAL_IDENTIFIER = 'bf29f335-4ed9-4235-9196-e6cb885c9dac';
export const APPLICATION_VARIABLE_IDS = {
  quoteApprovalThresholdInr: 'cd3e48f3-68ec-4d8c-aa2e-482a0ff08b9b',
  fxRatesToInr: '80c6783c-dbdb-4a8e-9efc-cddc20dc206e',
  serviceHolidays: '7d7f5e50-466f-420b-9510-345885ce2779',
  internalApiUrl: '44c3e065-30d3-42b0-87cc-fe4fd27a5385',
  internalApiToken: 'a19487bf-1178-46ff-9939-eddc0cc17e72',
  internalWorkspaceId: 'c1bac560-b255-4c3d-af45-cb47616867ca',
  sequenceSenderConnectionId: '02d58f9e-ef2f-4dc1-8d78-5b85bd759cf3',
  reorderCycleDays: '46787e4c-e508-4b75-8109-02ed92e2a1a1',
  commandAiEnabled: '3809c6fa-bb23-41b7-a82d-b2b03ad288cb',
  digestRecipients: 'a5c51a3b-88fe-4d60-a692-a7e7f0e5add4',
  routingRules: 'cb892a53-4bef-45ef-82c9-ce8078bd7db5',
  digestSenderConnectionId: 'fe73660b-1894-48b2-baa5-b78ff56524b5',
  whatsappPhoneNumberId: 'fdea6e97-cc70-416a-9292-e624e3f05671',
  whatsappAppSecret: '03b1d51c-0115-4afe-b489-c6ff7f931590',
  whatsappVerifyToken: 'f4b0b77a-19ac-4902-b2a8-87856c75d185',
  whatsappLiveSendEnabled: '2a69eb9f-0ca0-45f3-8373-446074943140',
  whatsappTestRecipients: 'aaa9c528-0ddb-4994-8136-918d0dfe1a23',
  whatsappOpeningTemplate: '27c61211-a43e-4239-929c-5c063bacf2e8',
  whatsappOpeningTemplateLanguage: 'd7ed0102-ef2e-421a-9fd1-b1425b49b65d',
  whatsappGraphUrl: '8f7bf16d-f217-4519-b48e-d7987db6a31b',
} as const;
export const DEFAULT_ROLE_UNIVERSAL_IDENTIFIER = '4ed3f414-c8bb-4b82-aa22-ae01ae2b9e92';

export const OBJECT_IDS = {
  product: 'ea99c355-2959-4af2-b031-5544d3260d9c',
  enquiry: '8f55af17-9114-4cc3-acaa-0fd0e149570b',
  quotation: '4e49475f-609a-4107-844c-6e607db9b95e',
  supplierQuote: 'b6cf35d8-eb93-411a-a8a5-38fd2c6c60bf',
  manufacturingJob: '7aca3ae2-096f-44c7-9084-6d0d74792f1a',
  interaction: '9d69804e-a098-46b8-9250-bfbf6d360d5a',
  stageTransition: 'd2852050-0b96-48e2-be07-0ebc9975e0da',
  orderRequest: 'cb4810df-9d45-4808-8af5-1b067a163386',
  mergeAudit: '0b3838bd-869a-4bcb-b4a2-1d160d9c7212',
  serviceCase: '2fca2920-0082-4ed8-b120-7b7e80ec4ba6',
  sequence: '1720cb01-0375-4f24-affd-f9f1c0bcf4de',
  sequenceEnrollment: '13806443-c641-4813-b785-20eacc345ee2',
  commandLog: '159c1d1d-c1e0-46ea-81f0-1743d07582ae',
} as const;

export const LABEL_FIELD_IDS = {
  product: '47916c82-5a88-4bb8-8943-ee772cfd0731',
  enquiry: 'b3058fd6-f118-4df0-a639-b9c980e627e4',
  quotation: 'bfa24106-740f-451c-8f89-50d596bdb7b8',
  supplierQuote: '37e657fb-940d-4118-9059-46b5fcff3bc9',
  manufacturingJob: 'c7cb1ad8-4cd8-4edb-971e-d52aabae4c99',
  interaction: '446c3a43-6ba8-4906-81d1-259ad5c1966c',
  stageTransition: '4b846ea4-095b-4859-9397-3ec1c3af7bab',
  orderRequest: '633b5dc5-8ded-43ec-ab8e-80788057ecc0',
  mergeAudit: '4a35ee41-f48a-4935-8244-4a0d1b1c59c8',
  serviceCase: '8b192678-e91c-4f80-a669-b93e14f7cb85',
  sequence: '551ae53e-d59d-4525-b0f6-5a12f7946281',
  sequenceEnrollment: 'db77cd92-dcfc-46d9-8a20-f24c9c97014e',
  commandLog: '9a9ad547-907a-48ca-b4db-98666a897386',
} as const;

// Each relation is a pair: the MANY_TO_ONE side and its ONE_TO_MANY inverse.
export const RELATION_IDS = {
  enquiryBuyer: '29d230d0-c0a0-4966-a368-d3263a9cfd13',
  companyEnquiries: '5756342a-fc64-4929-8425-4758a43a36d2',
  enquiryContact: 'c70bcc37-d2e5-4aa7-98a8-c341f7771e50',
  personEnquiries: '24a14478-d412-4a4c-99b3-51148fe086da',
  enquiryProduct: '3067cf41-b848-436b-808a-fad49602b3af',
  productEnquiries: 'b9eac770-6feb-431c-a4fa-a4d2909417f4',
  enquiryOpportunity: 'e818f958-51f1-49f3-9bb1-929a8eb8e34a',
  opportunityEnquiries: '64d2b2dc-8e06-499d-8cf0-bffa07dc20c9',
  quotationEnquiry: 'a8a3bee4-4ba8-45dc-905e-2f9e4f63f8da',
  enquiryQuotations: '12d3c2f3-4ad8-4db6-8670-8300faf3e731',
  quotationProduct: 'a74c2438-5ce2-47c3-927d-c59571036c59',
  productQuotations: '6d83c52d-e63c-42e3-b869-3e5fbfcf9339',
  supplierQuoteSupplier: '360383df-84f9-4583-bf7c-9b19cebc0b5b',
  companySupplierQuotes: '8b9552c6-d8aa-4404-9829-13a71302e967',
  supplierQuoteProduct: 'cd0f67b4-bb8b-43a2-8fc8-f0ced06a3a78',
  productSupplierQuotes: '7a0d0543-a1ab-43c2-bf9c-74cadf899291',
  manufacturingJobClient: 'dfacd0ab-ea00-4963-bd96-a5fe21708be1',
  companyManufacturingJobs: '7ca8cf6d-909c-4050-9546-e23574849521',
  manufacturingJobProduct: 'b7e4cc9e-377f-4b91-b480-ff421109373a',
  productManufacturingJobs: 'f06b6e4a-33bb-4e67-a28d-4cf3700e8a90',
  interactionCompany: 'e1113898-f068-4475-b5e3-9ba1e16ae308',
  companyInteractions: 'b536193c-d755-4cfd-9a12-f1a23863ee28',
  orderRequestQuotation: '0ecc63fb-1ea0-4bbe-b0b4-1864ca9b7c46',
  quotationOrderRequests: 'bbaab447-ebbc-4534-8e72-8bbd8012b6f6',
  interactionPerson: 'e829d8c6-986a-4cd0-8ed9-26f67162ba0e',
  personInteractions: '26dfbc27-96e8-4929-b3f7-8bf69219c8ef',
  serviceCaseCompany: '2e016f69-b621-453d-8298-169ac4ff6196',
  companyServiceCases: 'dd696172-3941-4150-9f8c-8e1fdcb25fe8',
  serviceCasePerson: '88ac224b-c88e-41a4-846a-97c08dcf6320',
  personServiceCases: '73a22f7a-2be3-4f3e-8582-727f9bc462d8',
} as const;

export const STANDARD_OBJECT_FIELD_IDS = {
  companyPartyType: '39a04646-f5ad-4537-a2fa-8fd6f47591a4',
  companyGstin: '935847c8-6a8e-4825-8397-d72a1e836835',
  companyTier: '017e1e7b-76e0-4fbb-9e8a-91321531c086',
  companyPartySource: '0ce12d65-f388-4229-8baf-42cd8d95669c',
  personEmailVerification: 'ffd2259b-9099-4fde-afbd-b559ef058c47',
  personEmailVerifiedAt: '74f2cca2-5812-4382-9e02-f9a9e3992197',
  personWhatsapp: 'bbb50cb8-0c8b-4eec-8ed6-d3dcd607e3bc',
  personPreferredLanguage: '5a2f6c86-06b3-45eb-a061-dc4d1b6f5db7',
  opportunitySourceEnquiryKey: 'a10e1a6b-1123-4416-88fa-d7cd69a35e71',
  companyAiSummary: '0e4a36cb-5e8f-46c0-9f19-4b837cea8177',
  companyAiSummaryAt: '2e424f14-21d5-4abc-a31e-ce75cc5e64ae',
  companyAiSummarySource: '90a8da28-9398-4d5a-ba76-f285276006f9',
  opportunityStageVersion: '6d4bc08a-44eb-40ba-a9fe-c763c1fea64e',
} as const;

export const LOGIC_FUNCTION_IDS = {
  convertEnquiry: '0c80a56e-4214-4338-ae3d-284b4f78de3d',
  transitionQuotation: 'fe663519-6785-4cab-ad7e-c1d9f146680c',
  transitionEnquiry: '7eef85dd-7eff-4127-990d-35bc5b0ba041',
  mergeCompanies: '8a4ea5a8-830d-446d-a9c6-767e51f1e991',
  ingestEmailEnquiry: 'f6ca4858-b120-4370-8e50-3fd282b9a736',
  rankFollowUps: '30eae7c7-ed7d-4ce1-b89b-ebe1be0f8fe4',
  draftQuotation: 'a9e2c737-cfce-4b68-bcdc-ed457242e667',
  dailyDigest: '02e521e0-0687-4823-b65f-28b5cad04593',
  recordSupplierQuote: '99410805-a993-4093-8a6e-508b2a890047',
  requestOrder: 'ddaf7cbb-4959-40b1-9d5d-72f70411314b',
  openCase: '9f4d671d-3c18-4549-adb9-9b0025359ce9',
  transitionCase: '06a715a4-7e12-4c12-92b9-e93049b62bb5',
  checkCaseSlas: 'a84bed7f-df23-494e-8899-92f4dd36c829',
  manageSequence: '3c42bb4f-c81b-41cd-9ba6-72a34e4877a6',
  advanceSequences: 'f0b5f420-df6a-4c41-8daa-9f128966991f',
  exportOrderRequests: '415177eb-85be-426a-9e61-44dff36826d1',
  recordErpDecision: '8b8eec7a-d329-462f-b5f2-ea27d53b933e',
  createRenewals: 'db22c8ac-4831-4deb-bd60-7a88f5c9ac17',
  crmCommand: '6155e12c-2ac1-402e-8271-fb99e47d0368',
  crmHealth: '5e2a7c41-8d3f-4b9e-a1c6-2f7d9e0b4a53',
  weeklyReport: '9a947b68-1540-4d9f-8639-71efc1a4eaa9',
  routeEnquiries: 'd5e93273-37c1-4dd7-b494-2368a4c76c4e',
} as const;

export const COMMAND_UI_IDS = {
  talkToCrmFrontComponent: 'bdab8531-0c24-4311-beb1-df3a5a681113',
  talkToCrmCommandMenuItem: '2b8f0c6e-6a4d-4d2f-9d7a-0f3c1e5b7a21',
  ctaAssistantAgent: '3c9a1d7f-7b5e-4e3a-8e8b-1a4d2f6c8b32',
  healthFrontComponent: '6f3b8d52-9e4a-4cad-b2d7-3a8e0f1c5b64',
  healthCommandMenuItem: '7a4c9e63-0f5b-4dbe-83e8-4b9f1a2d6c75',
} as const;

export const SERVICE_CASE_FIELD_IDS = {
  caseKey: 'a86eb335-b5f7-4aaf-998e-534a0a33dd08',
  status: '7241eb78-88bd-4937-810d-b8a423d96b09',
  priority: '77d403a1-7e01-40dc-b141-ecb7ad4b0a89',
  category: '9ffc4e86-8b74-45a7-8aba-a58da3bb1877',
  queue: '45170b37-bdb5-4a3e-b7da-c9377ab431ad',
  assignedTo: '5a022488-335f-4a51-bc48-65d507b6e243',
  resolutionDueAt: '47ff81a5-7b90-4b55-8038-0feacc4d11a8',
  firstResponseDueAt: 'a3c5790b-3072-48c8-bc04-70d398fb09c9',
  slaBreach: '17ec660d-cb22-47f6-9ab8-afc586c2f043',
} as const;

export const VIEW_IDS = {
  allEnquiries: '35d38024-efba-4c1e-bab5-acb82b412b76',
  allCases: '44032a87-4fda-4165-83e8-0ddca5f249b6',
  openCases: 'ab9f6265-2747-44e1-a1e8-0124ed296a61',
  intakeQueue: '3993fabe-ce26-4e85-a44a-ca63b9dbff29',
  slaBreached: 'be7240c4-3b77-4a9d-97db-896f12022b03',
  unassignedEnquiries: '8dd6f3eb-3454-48ab-80a3-2a755e592ac0',
} as const;

export const NAVIGATION_MENU_ITEM_IDS = {
  enquiry: '96f892ef-5ad0-45d5-87d5-4162af449c93',
  quotation: 'a429932a-5b1e-4d81-9178-104a7e52fab0',
  product: '511b5756-ee08-48e3-b154-b3fd6389ef61',
  supplierQuote: 'b1f8bd0e-f07e-4aca-83d4-31566baae7f0',
  orderRequest: 'ee250cfc-2b69-429d-83cc-b5fe8e2082cb',
  serviceCase: '20ff0f37-b3da-40b4-8f30-42b13d57e721',
  manufacturingJob: '735ea715-68b3-473c-8c4f-927932cdd394',
  interaction: 'a65083eb-8297-4bcc-baad-b117b601586c',
  sequence: '0f7e025c-449a-449b-95f6-527265c7a953',
} as const;

export const ENQUIRY_FIELD_IDS = {
  status: '4818012a-7d24-4e85-a96a-265ae98a1bd2',
  classification: '820e0217-6e0d-48e1-af77-6ac7ad16bc11',
  receivedAt: 'a58d30fa-8c9b-46d8-a3a0-53c25f6c9537',
  assignedTo: '186c0552-1eba-4bc6-9b0e-b48e40d776ba',
  assignmentReason: '66033684-267d-49f1-a250-c9724ea0bcf0',
  assignedAt: '3fdcc374-fc23-4825-8b5e-d489ac04d536',
} as const;

export const WHATSAPP_IDS = {
  connectionProvider: 'a49c5ac1-1576-4923-8624-ae4d8239b5f9',
  messagingProvider: '51bccdd5-b42e-4c93-8f2e-490afd8c4173',
  identifyAccount: '4a714638-b71e-4d8b-a110-fa6fdf8d78b3',
  onConnect: '09930205-5631-4427-8740-339cd29d7a5a',
  receiveWebhook: '0b94eec4-26cb-4945-9d48-47e8c37bb9f5',
  processWebhook: '9fe88920-fb4d-4654-9456-2d5453c2eac8',
  sendMessage: '31b0cd02-25bc-4792-b756-93a87aaeb44d',
  startConversation: '4fd2be70-ac7d-4825-8d5c-8da613269b03',
  markThreadAsRead: '7fd8f31c-4feb-4974-98e3-89f1a1c3b8f0',
} as const;
