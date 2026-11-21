// Unit tests for the email alert adapter (src/lib/notify-email.ts): settings
// round-trip, MIME building (header-injection safe), and the HONEST recorded
// failure when the send_email binding is missing.
import { describe, it, expect } from 'vitest';
import {
  buildRawEmail,
  readEmailSettings,
  writeEmailSettings,
  readLastEmailAttempt,
  sendAlertEmail,
  maybeSendAlertEmail,
  EMAIL_BINDING_MISSING,
  EMAIL_LAST_ATTEMPT_KEY,
} from '../notify-email';

function fakeKV() {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
    _store: store,
  } as any;
}

describe('email settings', () => {
  it('defaults to disabled; round-trips the toggle', async () => {
    const kv = fakeKV();
    expect((await readEmailSettings(kv)).enabled).toBe(false);
    expect((await readEmailSettings(undefined)).enabled).toBe(false);
    await writeEmailSettings(kv, true);
    expect((await readEmailSettings(kv)).enabled).toBe(true);
    await writeEmailSettings(kv, false);
    expect((await readEmailSettings(kv)).enabled).toBe(false);
  });
});

describe('buildRawEmail', () => {
  it('builds valid headers + body', () => {
    const raw = buildRawEmail({
      from: 'hq@example.com',
      to: 'owner@example.com',
      subject: 'Deploy failed — Site 1',
      text: 'Status: failed',
    });
    expect(raw).toContain('From: Website HQ <hq@example.com>');
    expect(raw).toContain('To: owner@example.com');
    expect(raw).toContain('Subject: Deploy failed — Site 1');
    expect(raw).toContain('Content-Type: text/plain; charset=utf-8');
    expect(raw).toMatch(/Message-ID: <[^>]+@example\.com>/);
    expect(raw.endsWith('\r\nStatus: failed\r\n')).toBe(true);
  });

  it('strips CR/LF from header values (no header injection)', () => {
    const raw = buildRawEmail({
      from: 'hq@example.com',
      to: 'owner@example.com',
      subject: 'evil\r\nBcc: attacker@example.com',
      text: 'body',
    });
    // The injected newline is collapsed — no line in the message STARTS with Bcc:.
    const lines = raw.split('\r\n');
    expect(lines.some((l) => l.startsWith('Bcc:'))).toBe(false);
    expect(lines.some((l) => l.startsWith('Subject: evil Bcc: attacker@example.com'))).toBe(true);
  });
});

describe('sendAlertEmail (binding missing → honest recorded failure)', () => {
  it('records the exact unavailable reason without a NOTIFY_EMAIL binding', async () => {
    const data = fakeKV();
    const attempt = await sendAlertEmail({ DATA: data } as any, 'Test subject', 'Test body');
    expect(attempt.ok).toBe(false);
    expect(attempt.error).toBe(EMAIL_BINDING_MISSING);
    // The attempt is persisted for /settings to surface.
    const stored = await readLastEmailAttempt(data);
    expect(stored?.ok).toBe(false);
    expect(stored?.error).toBe(EMAIL_BINDING_MISSING);
    expect(stored?.subject).toBe('Test subject');
    expect(data._store.has(EMAIL_LAST_ATTEMPT_KEY)).toBe(true);
  });

  it('maybeSendAlertEmail is a no-op while alerts are disabled', async () => {
    const data = fakeKV();
    const result = await maybeSendAlertEmail({ DATA: data } as any, 's', 'b');
    expect(result).toBeNull();
    expect(await readLastEmailAttempt(data)).toBeNull(); // nothing attempted

    await writeEmailSettings(data, true);
    const attempted = await maybeSendAlertEmail({ DATA: data } as any, 's', 'b');
    expect(attempted?.ok).toBe(false); // binding still missing — honest failure
  });
});
