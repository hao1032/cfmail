export type Mailbox = {
  id: string;
  localPart: string;
  address: string;
  active: boolean;
  unreadCount: number;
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

export type MailQuery = {
  mailboxId?: string;
  search?: string;
  unread?: boolean;
  page?: number;
};

export type MailPage = { items: MailSummary[]; total: number };

export interface MailRepository {
  domain(): Promise<string>;
  mailboxes(): Promise<Mailbox[]>;
  createMailbox(localPart: string): Promise<Mailbox>;
  setMailboxActive(id: string, active: boolean): Promise<void>;
  messages(query: MailQuery): Promise<MailPage>;
  message(id: string): Promise<MailDetail>;
  setRead(id: string, read: boolean): Promise<void>;
  deleteMessage(id: string): Promise<void>;
  attachmentUrl(messageId: string, attachmentId: string): string;
}
