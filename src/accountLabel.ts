export interface AccountIdentity {
  provider: string;
  variant: string;
  account?: string;
}

const BCA_MASKED_ACCOUNT = /^(?:Rekening Tahapan|Rekening Koran|Rekening) •••• (\d{4})$/;

/** Label varian laporan untuk penyedia yang memakai nama blok/format. */
export function variantLabel(variant: string): string {
  if (variant === 'rekening-tahapan') return 'Rekening Tahapan';
  if (variant === 'rekening-koran') return 'Rekening Koran';
  if (variant === 'rekening-tabungan') return 'Rekening Tabungan';
  if (variant === 'format-lama') return 'Legacy layout';
  if (variant === 'format-baru') return 'New layout';
  if (variant === 'e-statement') return 'E-Statement';
  if (variant === 'tagihan-bulanan') return 'Monthly bill';
  if (variant === 'dompet-digital') return 'Digital wallet';
  if (variant === 'tabungan-jago') return 'Tabungan by Jago';
  if (variant === 'riwayat-pesanan') return 'Order history';
  return variant;
}

/**
 * Label ringkas untuk akun BCA hasil parser: "BCA 1234" dari nomor rekening tersamar.
 * Mengembalikan null untuk akun bernama lain buatan adapter/tes agar label lamanya dipertahankan.
 */
export function bcaAccountLabel(input: AccountIdentity): string | null {
  if (input.provider.trim().toUpperCase() !== 'BCA') return null;
  const account = input.account?.trim();
  if (account) {
    const match = BCA_MASKED_ACCOUNT.exec(account);
    return match?.[1] ? `BCA ${match[1]}` : null;
  }
  if (input.variant === 'rekening-tahapan') return 'BCA Tahapan';
  if (input.variant === 'rekening-koran') return 'BCA Koran';
  return 'BCA';
}

/** Nama akun tanpa prefiks penyedia untuk judul blok Reports. */
export function statementDisplayName(input: AccountIdentity): string {
  return bcaAccountLabel(input) ?? input.account?.trim() ?? variantLabel(input.variant);
}

/** Label akun dengan prefiks penyedia untuk Transaksi, Review, dan bukti. */
export function accountChipLabel(input: AccountIdentity): string {
  return (
    bcaAccountLabel(input) ??
    [input.provider, input.account ?? input.variant].filter(Boolean).join(' · ')
  );
}
