import type { TransferCandidate } from '../analysis/ownership';

type TransferCardVariant = 'virtual-account' | 'repeat' | 'one-off';

export type TransferCardAction = 'internal-once' | 'remember' | 'not-internal';

interface TransferCardCopy {
  eyebrow: string;
  eyebrowClass: string;
  heading: string;
  decisionNote?: string;
  markOnceLabel: string;
  markOnceHint: string;
  rememberLabel: string;
  rememberHint: string;
  rememberReason: string;
  notInternalLabel: string;
  primaryAction: TransferCardAction;
  actionOrder: readonly TransferCardAction[];
  notInternalQuiet: boolean;
}

export function transferCardVariant(candidate: TransferCandidate): TransferCardVariant {
  if (candidate.destinationKind === 'virtual-account') return 'virtual-account';
  return candidate.canRemember ? 'repeat' : 'one-off';
}

export const TRANSFER_CARD_COPY: Record<TransferCardVariant, TransferCardCopy> = {
  'virtual-account': {
    eyebrow: 'Virtual account',
    eyebrowClass: ' is-virtual',
    heading: 'Payment or your own account?',
    decisionNote:
      'Virtual accounts can be bills, purchases, or your own wallet top-up. Rekon cannot tell which from the bank line alone.',
    markOnceLabel: 'My own account',
    markOnceHint: 'Only this payment',
    rememberLabel: 'Remember as my own account',
    rememberHint: 'Also future payments to this VA',
    rememberReason:
      'The destination virtual account identity cannot be confirmed yet. A similar name alone is not enough to remember this virtual account.',
    notInternalLabel: 'Payment or bill',
    primaryAction: 'not-internal',
    actionOrder: ['not-internal', 'internal-once', 'remember'],
    notInternalQuiet: false,
  },
  repeat: {
    eyebrow: 'Repeat destination',
    eyebrowClass: ' is-repeat',
    heading: 'Transfer to your own account?',
    markOnceLabel: 'Mark once',
    markOnceHint: 'Only this transfer',
    rememberLabel: 'Remember destination',
    rememberHint: 'Also future transfers',
    rememberReason:
      'The destination account identity cannot be confirmed yet. A similar name alone is not enough to remember this account.',
    notInternalLabel: 'Not an internal transfer',
    primaryAction: 'remember',
    actionOrder: ['remember', 'internal-once', 'not-internal'],
    notInternalQuiet: true,
  },
  'one-off': {
    eyebrow: 'One-off transfer',
    eyebrowClass: '',
    heading: 'Transfer to your own account?',
    markOnceLabel: 'Mark once',
    markOnceHint: 'Only this transfer',
    rememberLabel: 'Remember destination',
    rememberHint: 'Also future transfers',
    rememberReason:
      'The destination account identity cannot be confirmed yet. A similar name alone is not enough to remember this account.',
    notInternalLabel: 'Not an internal transfer',
    primaryAction: 'internal-once',
    actionOrder: ['internal-once', 'remember', 'not-internal'],
    notInternalQuiet: true,
  },
};

interface RememberDialogCopy {
  title: string;
  body: string;
  pendingSingular: string;
  emptyNote: string;
  confirmLabel: string;
}

const REMEMBER_DIALOG_COPY: Record<'virtual-account' | 'account', RememberDialogCopy> = {
  'virtual-account': {
    title: 'Remember this VA as your own?',
    body: 'This virtual account and future payments to the same VA number will be treated as transfers to your own account. Only save this if the VA belongs to your own wallet or account. This rule is saved in this browser and can be forgotten in Sources.',
    pendingSingular: 'other undecided payment',
    emptyNote: 'No other payments to this VA in the current data.',
    confirmLabel: 'Remember as mine',
  },
  account: {
    title: 'Remember this destination account?',
    body: 'This transfer and other transfers to the same account will be treated as internal transfers. This rule is saved in this browser and can be forgotten in Sources.',
    pendingSingular: 'other undecided transfer',
    emptyNote: 'No other transfers to this account in the current data.',
    confirmLabel: 'Remember account',
  },
};

export function rememberDialogCopy(candidate: TransferCandidate): RememberDialogCopy {
  return candidate.destinationKind === 'virtual-account'
    ? REMEMBER_DIALOG_COPY['virtual-account']
    : REMEMBER_DIALOG_COPY.account;
}

interface TransferPartitions {
  repeat: TransferCandidate[];
  virtualAccount: TransferCandidate[];
  oneOff: TransferCandidate[];
}

export function partitionTransfers(candidates: readonly TransferCandidate[]): TransferPartitions {
  const repeat: TransferCandidate[] = [];
  const virtualAccount: TransferCandidate[] = [];
  const oneOff: TransferCandidate[] = [];
  for (const candidate of candidates) {
    const variant = transferCardVariant(candidate);
    if (variant === 'virtual-account') virtualAccount.push(candidate);
    else if (variant === 'repeat') repeat.push(candidate);
    else oneOff.push(candidate);
  }
  return { repeat, virtualAccount, oneOff };
}

export function nextTransferIdAfterRemoval(
  candidates: readonly TransferCandidate[],
  removedId: string,
  excludeDestinationKey?: string,
): string | null {
  const { repeat, virtualAccount, oneOff } = partitionTransfers(candidates);
  const ordered = [...repeat, ...virtualAccount, ...oneOff];
  const position = ordered.findIndex((candidate) => candidate.id === removedId);
  const remaining = ordered.filter(
    (candidate) => candidate.id !== removedId && candidate.destinationKey !== excludeDestinationKey,
  );
  if (remaining.length === 0) return null;
  if (position < 0) return remaining[0]?.id ?? null;
  return remaining[Math.min(position, remaining.length - 1)]?.id ?? null;
}
