"use client";
import { createContext, useContext, type RefObject } from "react";
import type { Named } from "../shared/mentions.ts";
import type { Doc } from "../shared/doc.ts";
import type { Ep, WorkData } from "./parts.tsx";

/** 원고 화면이 열려 있을 때 다른 칸에서 쓰는 손잡이 */
export type Handle = {
  episodeId: string;
  /** 저장을 끝내고 그 버전을 준다. */
  flush: () => Promise<number>;
  /** 서버가 원고를 바꾸는 요청. 저장 → 요청 → 화면 반영을 한 번에 한다. */
  change: <T extends { version?: number; doc?: Doc }>(f: (version: number) => Promise<T>) => Promise<T>;
  range: () => { from: number; to: number; text: string };
  find: (quote: string) => boolean;
  mark: (list: { quote: string; cls: string }[]) => void;
  /** 수락하지 않은 글이 들어갈 자리를 원고에 표시한다. */
  slots: (list: { p: Spotted; label: string }[]) => void;
  /** 제안이 들어갈 자리. 그 자리의 글이 바뀌었으면 null. */
  where: (p: Spotted) => { from: number; to: number } | null;
  /** 그 자리가 보이게 옮긴다. */
  reveal: (at: number) => void;
  /** 방금 들어간 글을 보여 주고 그 끝에서 이어 쓰게 한다. 자리 표시는 지우고, 남은 제안은 AI 창이 다시 표시한다. 되돌리는 함수를 준다. */
  land: (at: { from: number; to: number }) => () => void;
  memos: () => { id: string; text: string; quote: string }[];
};
export type Spotted = { original: string; value: any };
export type Ask = { selection?: string; text?: string };
export type SpaceCtx = {
  workId: string; work: WorkData; eps: Map<string, Ep>; names: (Named & { kind: string })[]; options: any; view: string; id: string | undefined; ep: string | null;
  go: (path: string) => void; reload: () => Promise<void>; changed: (what: string) => void; tick: Record<string, number>;
  editor: RefObject<Handle | null>; panel: (tab?: "talk" | "ref" | "chk", wide?: boolean) => void; startRun: (body: object, wide?: boolean) => Promise<string | undefined>; ask: Ask | null; setAsk: (a: Ask | null) => void;
};
export const Ctx = createContext<SpaceCtx | null>(null);
export const useSpace = () => useContext(Ctx)!;
