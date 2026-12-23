import { describe, expect, it } from 'vitest';

import { accountChipLabel, bcaAccountLabel, statementDisplayName } from '../src/accountLabel';
import { fallbackAccountLabel } from '../src/analysis/shared';
import type { CanonicalEvent } from '../src/analysis/events';

describe('label akun BCA', () => {
  it('memakai BCA 1234 di semua helper tampilan', () => {
    const account = {
      provider: 'BCA',
      variant: 'rekening-tahapan',
      account: 'Rekening Tahapan •••• 1234',
    };
    expect(bcaAccountLabel(account)).toBe('BCA 1234');
    expect(statementDisplayName(account)).toBe('BCA 1234');
    expect(accountChipLabel(account)).toBe('BCA 1234');
    expect(fallbackAccountLabel(account as unknown as CanonicalEvent)).toBe('BCA 1234');
  });

  it('fallback ke jenis laporan saat nomor rekening tidak ada', () => {
    expect(bcaAccountLabel({ provider: 'BCA', variant: 'rekening-tahapan' })).toBe('BCA Tahapan');
    expect(bcaAccountLabel({ provider: 'BCA', variant: 'rekening-koran' })).toBe('BCA Koran');
    expect(statementDisplayName({ provider: 'BCA', variant: 'rekening-tahapan' })).toBe(
      'BCA Tahapan',
    );
    expect(accountChipLabel({ provider: 'BCA', variant: 'rekening-koran' })).toBe('BCA Koran');
  });

  it('tidak mengubah label penyedia lain atau akun bernama khusus', () => {
    expect(
      statementDisplayName({
        provider: 'Jenius',
        variant: 'e-statement',
        account: 'Flexi Saver',
      }),
    ).toBe('Flexi Saver');
    expect(
      accountChipLabel({ provider: 'GoPay', variant: 'dompet-digital', account: 'GoPay Saldo' }),
    ).toBe('GoPay · GoPay Saldo');
    expect(
      statementDisplayName({
        provider: 'BCA',
        variant: 'rekening-tahapan',
        account: 'Rekening Contoh A',
      }),
    ).toBe('Rekening Contoh A');
  });
});
