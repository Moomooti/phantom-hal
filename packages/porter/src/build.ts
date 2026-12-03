import type { Capability, Menu, MenuItem, OptionGroup } from '@phantom-hal/protocol';
import { validateMenu } from '@phantom-hal/protocol';
import type { MenuValidation } from '@phantom-hal/protocol';
import type { MappingDraft } from './mapping';
import type { Table, VendorData } from './read';

export interface MenuDraft {
  menu: Menu;
  validation: MenuValidation;
  /** 매핑으로 채우지 못해 기본값을 쓴 것. */
  defaults: string[];
}

const toNumber = (value: string | undefined): number => {
  const n = Number((value ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
};

/** 매핑 초안으로 표준 메뉴 초안을 만든다. 검증 결과를 함께 돌려준다(PCT 1번과 같은 검사). */
export function buildMenu(data: VendorData, mapping: MappingDraft): MenuDraft {
  const defaults: string[] = [];
  if (mapping.standardMenu !== null) {
    const menu = data.standardMenus.find((entry) => entry.file === mapping.standardMenu)!.value as Menu;
    return { menu: structuredClone(menu), validation: validateMenu(menu), defaults };
  }
  const table = (file: string | null): Table | undefined => data.tables.find((candidate) => candidate.file === file);
  const items = table(mapping.tables.items);
  const options = table(mapping.tables.options);
  const store = table(mapping.tables.store);
  const get = (row: Record<string, string> | undefined, field: string): string | undefined => {
    const source = mapping.fields[field];
    return source === undefined || row === undefined ? undefined : row[source.column];
  };
  const split = (value: string | undefined): string[] =>
    (value ?? '')
      .split(mapping.values.listSeparator)
      .map((part) => part.trim())
      .filter((part) => part !== '');
  const truthy = (value: string | undefined) => mapping.values.trueValues.includes((value ?? '').trim().toUpperCase());

  const storeRow = store?.rows[0];
  const capabilities = new Set<Capability>();
  for (const token of [...split(get(storeRow, 'store.services')), ...split(get(storeRow, 'store.payments'))]) {
    const capability = mapping.values.capabilities[token.toUpperCase()];
    if (capability !== undefined) capabilities.add(capability);
  }
  if (capabilities.size === 0) {
    defaults.push('capabilities: 자료에 없어 dineIn, payAtTerminal로 둔다');
    capabilities.add('dineIn').add('payAtTerminal');
  }
  const name = get(storeRow, 'store.name');
  const currency = get(storeRow, 'store.currency');
  const lang = get(storeRow, 'store.lang');
  if (name === undefined) defaults.push('store.name: 자료에 없어 원본 폴더 이름을 쓴다');
  if (currency === undefined) defaults.push('store.currency: 자료에 없어 KRW');
  if (lang === undefined) defaults.push('store.lang: 자료에 없어 ko');

  const categories = new Map<string, { id: string; name: string }>();
  const itemList: MenuItem[] = (items?.rows ?? []).map((row) => {
    const id = get(row, 'items.id') ?? '';
    const category = get(row, 'items.category') ?? 'default';
    if (!categories.has(category)) categories.set(category, { id: category, name: get(row, 'categories.name') ?? category });
    const item: MenuItem = {
      id,
      category,
      name: get(row, 'items.name') ?? id,
      description: get(row, 'items.description') ?? '',
      price: toNumber(get(row, 'items.price')),
      allergens: split(get(row, 'items.allergens')),
      soldOut: truthy(get(row, 'items.soldOut')),
      optionGroups: [],
    };
    const image = get(row, 'items.imageUrl');
    if (image !== undefined && image !== '') item.imageUrl = image;
    for (const entry of mapping.i18n.filter((candidate) => candidate.source.table === items?.file)) {
      const value = row[entry.source.column];
      if (value === undefined || value === '') continue;
      const text = (item.i18n ??= {});
      const slot = (text[entry.lang] ??= {});
      if (entry.field === 'items.name') slot.name = value;
      if (entry.field === 'items.description') slot.description = value;
    }
    return item;
  });

  // 옵션: (항목, 그룹)마다 묶는다.
  for (const row of options?.rows ?? []) {
    const item = itemList.find((candidate) => candidate.id === get(row, 'options.itemId'));
    if (item === undefined) continue;
    const groupId = get(row, 'options.groupId') ?? 'options';
    let group: OptionGroup | undefined = item.optionGroups.find((candidate) => candidate.id === groupId);
    if (group === undefined) {
      group = {
        id: groupId,
        name: get(row, 'options.groupName') ?? groupId,
        min: toNumber(get(row, 'options.min') ?? '0'),
        max: toNumber(get(row, 'options.max') ?? '1'),
        options: [],
      };
      item.optionGroups.push(group);
    }
    const optionId = get(row, 'options.optionId') ?? '';
    group.options.push({ id: optionId, name: get(row, 'options.optionName') ?? optionId, priceDelta: toNumber(get(row, 'options.priceDelta') ?? '0') });
  }

  const menu: Menu = {
    store: { name: name ?? data.dir.split(/[\\/]/).pop() ?? 'store', currency: currency ?? 'KRW', lang: lang ?? 'ko' },
    capabilities: [...capabilities],
    categories: [...categories.values()],
    items: itemList,
  };
  return { menu, validation: validateMenu(menu), defaults };
}
