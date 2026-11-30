export type Props = Record<string, string>;

export interface CrmRecord {
  id: string;
  properties: Props;
}

/** The CRM operations the engine needs. HubSpot is one implementation; the mock is another. */
export interface CrmAdapter {
  readonly name: string;
  /** Find a contact by any of the given property values (exact match), first match wins. */
  searchContact(by: { email?: string; phone?: string; sourceEventId?: string }): Promise<CrmRecord | null>;
  createContact(props: Props): Promise<CrmRecord>;
  updateContact(id: string, props: Props): Promise<CrmRecord>;
  getContact(id: string, properties: string[]): Promise<CrmRecord | null>;
  searchDeal(sourceEventId: string): Promise<CrmRecord | null>;
  createDeal(props: Props, contactId: string): Promise<CrmRecord>;
  getDeal(id: string, properties: string[]): Promise<CrmRecord | null>;
}
