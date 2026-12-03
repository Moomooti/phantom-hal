/** @phantom-hal/porter: AI 포트 생성기의 자료 읽기·뼈대·검사 실행 부분. 어댑터를 채우는 AI는 Kiro 훅이 맡는다. */
export { parseCsv, readVendor } from './read';
export type { Table, VendorData } from './read';
export { draftMapping } from './mapping';
export type { FieldSource, MappingDraft } from './mapping';
export { buildMenu } from './build';
export type { MenuDraft } from './build';
export { generatePort } from './generate';
export type { PortOptions, PortResult } from './generate';
