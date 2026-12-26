export type Mailbox = {
  id: string;
  localPart: string;
  address: string;
  active: boolean;
  unreadCount: number;
  latestAt: string;
  createdAt: string;
};

export type MailSummary = {
  id: string;
  mailboxId: string;
  from: string;
  to: string;
  subject: string;
  preview: string;
  receivedAt: string;
  unread: boolean;
  attachmentCount: number;
};

export type Attachment = {
  id: string;
  filename: string;
  contentType: string;
  size: number;
};

export type MailDetail = MailSummary & {
  text: string;
  html: string;
  attachments: Attachment[];
};

export type MailScope = { mailboxId?: string; snapshot: Record<string, string> };
export type MailQuery = MailScope & {
  search?: string;
  unread?: boolean;
  before?: [string, string];
};

export type MailPage = { items: MailSummary[]; hasMore: boolean };

export interface MailRepository {
  domain(): Promise<string>;
  mailboxes(id?: string): Promise<Mailbox[]>;
  createMailbox(localPart: string): Promise<Mailbox>;
  setMailboxActive(id: string | undefined, active: boolean): Promise<void>;
  messages(query: MailQuery): Promise<MailPage>;
  message(id: string): Promise<MailDetail>;
  setRead(id: string, read: boolean): Promise<void>;
  markAllRead(scope: MailScope): Promise<void>;
  deleteMessage(id: string): Promise<void>;
  attachmentUrl(messageId: string, attachmentId: string): string;
}
