import type { Table, VendorData } from './read';

/**
 * 매핑 초안: 제조사 열 → 표준 메뉴 필드. 열 이름을 낱말 사전으로 맞춘 초안이다. 사람(또는 다음 단계의 AI 훅)이 고친다.
 * 형식: `fields['items.name'] = { table: 'menu.csv', column: 'PRD_NM' }`.
 */
export interface FieldSource {
  table: string;
  column: string;
}

export interface MappingDraft {
  version: 1;
  source: string;
  /** 표준 메뉴 JSON이 이미 있으면 그 파일을 그대로 쓴다. */
  standardMenu: string | null;
  tables: { items: string | null; options: string | null; store: string | null };
  fields: Record<string, FieldSource>;
  /** 값 바꾸기 규칙(초안). */
  values: {
    listSeparator: string;
    trueValues: string[];
    capabilities: Record<string, 'dineIn' | 'takeout' | 'payOnPhone' | 'payAtTerminal'>;
  };
  /** 다른 언어 열(예: `PRD_NM_EN` → i18n.en.name). */
  i18n: { lang: string; field: string; source: FieldSource }[];
  /** 맞추지 못한 열. 사람이 확인한다. */
  unmapped: string[];
  /** 꼭 있어야 하는데 찾지 못한 필드. */
  missing: string[];
}

/** 표준 필드 → 열 이름 후보(대문자, 밑줄·공백 없앤 것과 비교). 흔한 POS 내보내기 이름을 모았다. [안] */
const SYNONYMS: Record<string, string[]> = {
  // 항목 표
  'items.id': ['PRDCD', 'PRODUCTCODE', 'PRODUCTID', 'ITEMID', 'ITEMCODE', 'SKU', 'MENUCD', 'MENUID', 'ID', 'CODE'],
  'items.name': ['PRDNM', 'PRODUCTNAME', 'ITEMNAME', 'MENUNM', 'MENUNAME', 'NAME', '상품명', '메뉴명'],
  'items.price': ['SALEPRC', 'PRICE', 'SALEPRICE', 'UNITPRICE', 'PRC', 'AMT', '가격', '판매가'],
  'items.category': ['CATCD', 'CATEGORYCODE', 'CATEGORYID', 'CATEGORY', 'CATID', 'GROUPCD'],
  'categories.name': ['CATNM', 'CATEGORYNAME', 'CATNAME', '분류명'],
  'items.soldOut': ['SOLDOUTYN', 'SOLDOUT', 'OUTOFSTOCK', 'STOCKOUT', '품절'],
  'items.description': ['PRDDESC', 'DESCRIPTION', 'DESC', 'ITEMDESC', '설명'],
  'items.allergens': ['ALLERGY', 'ALLERGEN', 'ALLERGENS', '알레르기'],
  'items.imageUrl': ['IMGURL', 'IMAGEURL', 'IMAGE', 'PHOTO'],
  // 옵션 표
  'options.groupId': ['OPTGRPCD', 'OPTIONGROUPID', 'OPTIONGROUPCODE', 'GROUPID', 'OPTGRP'],
  'options.groupName': ['OPTGRPNM', 'OPTIONGROUPNAME', 'GROUPNAME'],
  'options.itemId': ['PRDCD', 'PRODUCTCODE', 'ITEMID', 'SKU', 'MENUCD'],
  'options.min': ['MINSEL', 'MIN', 'MINSELECT', 'MINQTY'],
  'options.max': ['MAXSEL', 'MAX', 'MAXSELECT', 'MAXQTY'],
  'options.optionId': ['OPTCD', 'OPTIONID', 'OPTIONCODE'],
  'options.optionName': ['OPTNM', 'OPTIONNAME'],
  'options.priceDelta': ['ADDPRC', 'PRICEDELTA', 'EXTRAPRICE', 'ADDPRICE', 'OPTPRC'],
  // 가게 표
  'store.name': ['STORENM', 'STORENAME', 'SHOPNAME', 'SHOPNM'],
  'store.currency': ['CURRENCY', 'CUR', 'CURRENCYCODE'],
  'store.lang': ['LANG', 'LANGUAGE', 'LOCALE'],
  'store.services': ['SVCTYPE', 'SERVICETYPE', 'ORDERTYPE'],
  'store.payments': ['PAYTYPE', 'PAYMENTTYPE', 'PAYMENT'],
};

const REQUIRED = ['items.id', 'items.name', 'items.price', 'items.category'];

const key = (column: string): string => column.toUpperCase().replace(/[\s_\-.]/g, '');

/** 열 이름 끝의 언어 표시(`_EN`, `_JA`…)를 떼어 언어와 바탕 이름으로 나눈다. */
function splitLang(column: string): { base: string; lang: string } | null {
  const match = /^(.*?)[_\-. ]([A-Za-z]{2})$/.exec(column);
  if (match === null) return null;
  const lang = match[2]!.toLowerCase();
  return ['en', 'ja', 'zh', 'ko', 'fr', 'de', 'es', 'vi', 'th'].includes(lang) ? { base: match[1]!, lang } : null;
}

function find(table: Table, field: string): string | undefined {
  const synonyms = SYNONYMS[field] ?? [];
  for (const synonym of synonyms) {
    const column = table.columns.find((candidate) => key(candidate) === synonym);
    if (column !== undefined) return column;
  }
  return undefined;
}

function score(table: Table, fields: string[]): number {
  return fields.filter((field) => find(table, field) !== undefined).length;
}

/** 자료를 보고 매핑 초안을 만든다. */
export function draftMapping(data: VendorData): MappingDraft {
  const draft: MappingDraft = {
    version: 1,
    source: data.dir,
    standardMenu: data.standardMenus[0]?.file ?? null,
    tables: { items: null, options: null, store: null },
    fields: {},
    values: {
      listSeparator: '|',
      trueValues: ['Y', 'YES', 'TRUE', '1', 'O'],
      capabilities: {
        DINE_IN: 'dineIn',
        DINEIN: 'dineIn',
        EAT_IN: 'dineIn',
        TAKEOUT: 'takeout',
        TAKE_OUT: 'takeout',
        CARD: 'payAtTerminal',
        TERMINAL: 'payAtTerminal',
        MOBILE: 'payOnPhone',
        PHONE: 'payOnPhone',
      },
    },
    i18n: [],
    unmapped: [],
    missing: [],
  };
  if (draft.standardMenu !== null) return draft;

  // 표의 역할: 옵션 표(옵션 열이 가장 많은 것), 항목 표(항목 열), 가게 표(가게 열).
  const optionFields = ['options.groupId', 'options.optionId', 'options.optionName', 'options.min', 'options.max'];
  const itemFields = ['items.name', 'items.price', 'items.category', 'items.soldOut'];
  const storeFields = ['store.name', 'store.currency'];
  const pick = (fields: string[], exclude: (string | null)[]) =>
    [...data.tables]
      .filter((table) => !exclude.includes(table.file))
      .sort((a, b) => score(b, fields) - score(a, fields))
      .find((table) => score(table, fields) >= Math.min(2, fields.length));
  const options = pick(optionFields, []);
  const items = pick(itemFields, [options?.file ?? null]);
  const store = pick(storeFields, [options?.file ?? null, items?.file ?? null]);
  draft.tables = { items: items?.file ?? null, options: options?.file ?? null, store: store?.file ?? null };

  const used = new Map<string, Set<string>>();
  const assign = (table: Table | undefined, prefix: string) => {
    if (table === undefined) return;
    const columns = used.get(table.file) ?? new Set<string>();
    used.set(table.file, columns);
    for (const field of Object.keys(SYNONYMS).filter((name) => name.startsWith(prefix))) {
      const column = find(table, field);
      if (column !== undefined) {
        draft.fields[field] = { table: table.file, column };
        columns.add(column);
      }
    }
    // 언어 열: 바탕 이름이 맞는 필드에 i18n으로 잇는다.
    for (const column of table.columns) {
      const split = splitLang(column);
      if (split === null || columns.has(column)) continue;
      const base = { ...table, columns: [split.base] };
      const field = Object.keys(SYNONYMS)
        .filter((name) => name.startsWith(prefix))
        .find((name) => find(base, name) !== undefined);
      if (field !== undefined) {
        draft.i18n.push({ lang: split.lang, field, source: { table: table.file, column } });
        columns.add(column);
      }
    }
  };
  assign(items, 'items.');
  assign(items, 'categories.');
  assign(options, 'options.');
  assign(store, 'store.');

  for (const table of data.tables) {
    const columns = used.get(table.file) ?? new Set<string>();
    for (const column of table.columns) if (!columns.has(column)) draft.unmapped.push(`${table.file}:${column}`);
  }
  draft.missing = REQUIRED.filter((field) => draft.fields[field] === undefined);
  return draft;
}
