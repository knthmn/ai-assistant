import type { LucideIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  createMenuHandle,
  Menu,
  MenuItem,
  MenuPopup,
} from "@/components/ui/menu";
import {
  createTooltipHandle,
  Tooltip,
  TooltipContent,
} from "@/components/ui/tooltip";

export interface MessageAction {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

function createToolbarStop() {
  let current: string | undefined;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (messageId: string | undefined) => {
      if (messageId === current) return;
      current = messageId;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function createHandles() {
  return {
    tooltip: createTooltipHandle<ReactNode>(),
    menu: createMenuHandle<readonly MessageAction[]>(),
    toolbarStop: createToolbarStop(),
  };
}

const MessageActionsContext = createContext<
  ReturnType<typeof createHandles> | undefined
>(undefined);

export function useMessageActionHandles() {
  const handles = use(MessageActionsContext);
  if (handles === undefined) {
    throw new Error("Message actions need a MessageActionsProvider");
  }
  return handles;
}

export function useToolbarStop(messageId: string): boolean {
  const { toolbarStop } = useMessageActionHandles();
  return useSyncExternalStore(
    toolbarStop.subscribe,
    () => toolbarStop.get() === messageId,
    () => false,
  );
}

export function MessageActionsProvider({
  toolbarStop,
  listRef,
  children,
}: {
  toolbarStop?: string | undefined;
  listRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const [handles] = useState(createHandles);
  useLayoutEffect(() => {
    handles.toolbarStop.set(toolbarStop);
  }, [handles, toolbarStop]);
  const menuTrigger = useRef<Element>(undefined);
  const triggerLost = useRef(false);
  const [menuKey, setMenuKey] = useState(0);
  useEffect(() => {
    if (menuTrigger.current?.isConnected === false) {
      menuTrigger.current = undefined;
      triggerLost.current = true;
      handles.menu.close();
    }
  });
  return (
    <MessageActionsContext value={handles}>
      {children}
      <Tooltip handle={handles.tooltip}>
        {({ payload }) => <TooltipContent>{payload}</TooltipContent>}
      </Tooltip>
      <Menu
        handle={handles.menu}
        onOpenChange={(open, { trigger }) => {
          if (
            open &&
            menuTrigger.current !== undefined &&
            menuTrigger.current !== trigger
          ) {
            setMenuKey((key) => key + 1);
          }
          menuTrigger.current = open ? trigger : undefined;
          if (open) triggerLost.current = false;
        }}
      >
        {({ payload }) => (
          <MenuPopup
            key={menuKey}
            finalFocus={() =>
              triggerLost.current ? (listRef?.current ?? true) : true
            }
          >
            <MessageMenuItems actions={payload ?? []} />
          </MenuPopup>
        )}
      </Menu>
    </MessageActionsContext>
  );
}

export function MessageMenuItems({
  actions,
}: {
  actions: readonly MessageAction[];
}) {
  return actions.map((action) => (
    <MenuItem key={action.label} onClick={action.onSelect}>
      <action.icon aria-hidden />
      {action.label}
    </MenuItem>
  ));
}
