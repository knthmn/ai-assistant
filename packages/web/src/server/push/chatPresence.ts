export type ChatPresence = {
  enter(): () => void;
  isOpen(): boolean;
};

export function createChatPresence(): ChatPresence {
  let open = 0;
  return {
    enter() {
      open += 1;
      let left = false;
      return () => {
        if (left) return;
        left = true;
        open -= 1;
      };
    },
    isOpen: () => open > 0,
  };
}

const shared = new Map<string, ChatPresence>();

export function getSharedChatPresence(key: string): ChatPresence {
  let presence = shared.get(key);
  if (presence === undefined) {
    presence = createChatPresence();
    shared.set(key, presence);
  }
  return presence;
}
