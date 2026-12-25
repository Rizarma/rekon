import type { TransferCandidate } from '../analysis/ownership';

type TransferCardVariant = 'virtual-account' | 'repeat' | 'one-off';

export type TransferCardAction = 'internal-once' | 'remember' | 'not-internal';

interface TransferCardCopy {
  eyebrow: string;
  eyebrowModifier?: 'is-virtual' | 'is-repeat';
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

const STANDARD_TRANSFER_BASE = {
  heading: 'Transfer to your own account?',
  markOnceLabel: 'Mark once',
  markOnceHint: 'Only this transfer',
  rememberLabel: 'Remember destination',
  rememberHint: 'Also future transfers',
  rememberReason:
    'The destination account identity cannot be confirmed yet. A similar name alone is not enough to remember this account.',
  notInternalLabel: 'Not an internal transfer',
  notInternalQuiet: true,
} as const;

export function transferCardVariant(candidate: TransferCandidate): TransferCardVariant {
  if (candidate.destinationKind === 'virtual-account') return 'virtual-account';
  return candidate.canRemember ? 'repeat' : 'one-off';
}

export const TRANSFER_CARD_COPY: Record<TransferCardVariant, TransferCardCopy> = {
  'virtual-account': {
    eyebrow: 'Virtual account',
    eyebrowModifier: 'is-virtual',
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
    ...STANDARD_TRANSFER_BASE,
    eyebrow: 'Repeat destination',
    eyebrowModifier: 'is-repeat',
    primaryAction: 'remember',
    actionOrder: ['remember', 'internal-once', 'not-internal'],
  },
  'one-off': {
    ...STANDARD_TRANSFER_BASE,
    eyebrow: 'One-off transfer',
    primaryAction: 'internal-once',
    actionOrder: ['internal-once', 'remember', 'not-internal'],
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
