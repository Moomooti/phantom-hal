import type { Menu } from '@phantom-hal/protocol';
import type { MenuTexts } from './translate';

/** 되물음과 후보에 말로 답할 때 LLM에 넘기는 보기. */
export interface Choice {
  id: string;
  name: string;
}

/**
 * LLM에 맡기는 일. LLM은 "말이 메뉴의 어느 id를 가리키는가"와 번역만 답한다.
 * 이력, 모드, 이름은 넘기지 않는다. 넘기는 것은 사용자의 말, 언어 이름, 메뉴(공개 정보)뿐이다.
 * 프롬프트 글은 이 패키지에 없다. 실제 LLM을 쓰는 어댑터가 이 일을 프롬프트로 바꾼다.
 */
export type LlmTask =
  | { kind: 'order'; text: string; lang: string; menu: Menu }
  | { kind: 'explain'; text: string; lang: string; menu: Menu }
  | { kind: 'pick'; text: string; lang: string; choices: Choice[] }
  | { kind: 'translate'; lang: string; texts: MenuTexts };

/**
 * 바꿔 끼울 수 있는 LLM. 답은 `unknown`이고 이 패키지가 믿지 않고 읽는다.
 * 실제 LLM의 종류와 키는 `apps/phone`이 `.env`로 정해 이 모양으로 만들어 넘긴다.
 */
export interface LlmClient {
  run(task: LlmTask): Promise<unknown>;
}

/** 가짜 LLM의 답: 값 그대로, 일을 받아 값을 돌려주는 함수, 또는 던질 오류. */
export type ScriptedAnswer = unknown | ((task: LlmTask) => unknown);

export interface ScriptedLlm extends LlmClient {
  /** 받은 일을 받은 순서대로 남긴다. */
  readonly calls: LlmTask[];
}

/** 가짜 LLM이 던지게 하려면 답 자리에 이것을 둔다. */
export class ScriptedFailure {
  constructor(readonly message = 'scripted failure') {}
}

/**
 * 일의 종류마다 정해 둔 답을 돌려주는 가짜 LLM. 테스트와 키를 받기 전의 개발에 쓴다.
 * 답이 함수이면 일을 넘겨 부른 결과를, `ScriptedFailure`이면 거부된 Promise를 돌려준다.
 * 정해 두지 않은 종류의 일에는 `undefined`를 돌려준다.
 */
export function createScriptedLlm(answers: Partial<Record<LlmTask['kind'], ScriptedAnswer>>): ScriptedLlm {
  const calls: LlmTask[] = [];
  return {
    calls,
    async run(task: LlmTask): Promise<unknown> {
      calls.push(task);
      const answer = Object.hasOwn(answers, task.kind) ? answers[task.kind] : undefined;
      const value = typeof answer === 'function' ? (answer as (task: LlmTask) => unknown)(task) : answer;
      if (value instanceof ScriptedFailure) throw new Error(value.message);
      return value;
    },
  };
}

/** LLM을 부른다. 예외를 던지거나 거부되면 `undefined`(알아듣지 못함)다. */
export async function safeRun(llm: LlmClient, task: LlmTask): Promise<unknown> {
  try {
    return await llm.run(task);
  } catch {
    return undefined;
  }
}
