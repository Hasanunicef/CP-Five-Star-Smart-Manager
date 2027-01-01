export const DAYS = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

export const EXP = [
  ['waste', 'Waste / loss / discount', 'run'],
  ['oil', 'Oil', 'run'],
  ['gas', 'Gas', 'run'],
  ['tissue', 'Tissue / net / shop materials', 'run'],
  ['bun', 'Bun', 'run'],
  ['wastebill', 'Waste bill', 'run'],
  ['electric', 'Electricity bill', 'run'],
  ['snacks', 'Staff snacks', 'adm'],
  ['salary', 'Staff salary', 'adm'],
  ['internet', 'Internet bill', 'adm'],
  ['rent', 'Shop rent', 'adm'],
  ['other', 'Other cost', 'adm'],
  ['buyCP', 'Paid for CP products today', 'stock'],
  ['buyDrink', 'Paid for drinks today', 'stock']
];

export const STOCKKEYS = ['buyCP', 'buyDrink'];

export const CASHF = {
  due: 'Due today (customers)',
  remain: 'Remaining today',
  fpDue: 'Foodpanda & others due',
  foodiDue: 'Foodi delivery due',
  prevDue: 'Previous day due collected',
  prevRemain: 'Previous remaining collected',
  fpCol: 'Foodpanda & others collected',
  foodiCol: 'Foodi delivery collected',
  prevCash: 'Previous day cash carried',
  pos: 'POS transfer',
  bkash: 'bKash transfer',
  brac: 'BRAC QR transfer',
  otherTr: 'Other transfer',
  wdCash: 'Owner withdrawal (cash)',
  wdBank: 'Owner bank deposit',
  counted: 'Cash counted in hand'
};

export const CHANNELS = [
  { k: 'fp', name: 'Foodpanda & others', kind: 'platform', due: 'fpDue', col: 'fpCol' },
  { k: 'foodi', name: 'Foodi delivery', kind: 'platform', due: 'foodiDue', col: 'foodiCol' },
  { k: 'credit', name: 'Customer due', kind: 'credit', due: 'due', col: 'prevDue' },
  { k: 'remain', name: 'Remaining (customer balance)', kind: 'credit', due: 'remain', col: 'prevRemain' },
  { k: 'bkash', name: 'bKash to bank', kind: 'transfer', amt: 'bkash' },
  { k: 'brac', name: 'BRAC QR to bank', kind: 'transfer', amt: 'brac' },
  { k: 'pos', name: 'POS to bank', kind: 'transfer', amt: 'pos' },
  { k: 'otherTr', name: 'Other transfer', kind: 'transfer', amt: 'otherTr' }
];

export const PAY_METHODS = [
  { k: 'cash', name: 'Cash', cashKey: null },
  { k: 'bkash', name: 'bKash', cashKey: 'bkash' },
  { k: 'brac', name: 'BRAC QR', cashKey: 'brac' },
  { k: 'pos', name: 'Card / POS', cashKey: 'pos' },
  { k: 'fp', name: 'Foodpanda', cashKey: 'fpDue' },
  { k: 'foodi', name: 'Foodi', cashKey: 'foodiDue' },
  { k: 'due', name: 'Due', cashKey: 'due' }
];

export const STAFF_SECTIONS = [
  ['dash', 'Home'],
  ['pos', 'POS'],
  ['sales', 'Sales'],
  ['purchase', 'Buy'],
  ['stock', 'Stock']
];

export const OWNER_ONLY_SECTIONS = [
  ['outlook', 'Outlook'],
  ['records', 'Records'],
  ['setup', 'Setup'],
  ['staff', 'Admin']
];

export const SECTIONS = [...STAFF_SECTIONS, ...OWNER_ONLY_SECTIONS];

export const ALL_PERMS = SECTIONS.map(s => s[0]);

export const DEFAULT_STAFF_PERMS = ['pos', 'sales', 'purchase', 'stock'];

export const DEFSUP = { s01: 175, s02: 340, s03: 330, s04: 100, s05: 500, s06: 700, s07: 100, s08: 35, s09: 100, s10: 0 };

export const COLS = ['products', 'drinks', 'supplies', 'sales', 'purchases', 'counts', 'pos', 'settings', 'audit'];

export const OUTLETS = Array.from({ length: 10 }, (_, i) => 'Beach Cafe ' + (i + 1));

export const SUGG = { waste: 25, oil: 10, gas: 10, tissue: 10, bun: 5, wastebill: 25, snacks: 10, other: 15, sup: 10 };

export const FIXED = ['salary', 'rent', 'internet', 'electric'];

export const MAX_AUDIT = 300;
