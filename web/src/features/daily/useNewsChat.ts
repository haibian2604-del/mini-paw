import { useEffect, useMemo, useReducer } from "react";
import { createChatSession } from "@/features/chat/chatSession";
import * as chatApi from "@/features/chat/api";

export function useNewsChat() {
  const [, update] = useReducer((n: number) => n + 1, 0);
  const chat = useMemo(() => createChatSession({ ...chatApi, takeHandoffDraft: () => "" }, update), []);
  useEffect(() => () => chat.stop(), [chat]);
  return { chat, view: chat.view() };
}
