import { SendBoard } from '@workforce/api';
import { supabase, useAuth } from '@workforce/mobile';
import { useState, useSyncExternalStore } from 'react';

let kept: { who: string; board: SendBoard } | null = null;

/** One board for the Send tab and the hotel opened from it, so who was ticked and not sent yet stays. */
export function useSend() {
  const { profile } = useAuth();
  const [board] = useState(() => {
    const who = profile?.id ?? '';
    if (kept?.who !== who) kept = { who, board: new SendBoard(supabase()) };
    return kept!.board;
  });
  return { board, s: useSyncExternalStore(board.subscribe, board.get, board.get) };
}
