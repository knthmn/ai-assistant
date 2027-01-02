import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { LogOutIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { clearNativeHttpCache } from "@/lib/nativeApp";
import { client } from "@/lib/orpc";

import { signOutChatSession } from "../-chat/chatSession";

async function leave() {
  signOutChatSession();
  await clearNativeHttpCache();
  window.location.assign("/login");
}

export function SignOutButton() {
  const [signingOut, setSigningOut] = useState(false);
  const { t } = useLingui();

  async function signOut() {
    setSigningOut(true);
    try {
      await client.auth.signOut();
      await leave();
    } catch (error) {
      if (error instanceof ORPCError && error.code === "UNAUTHORIZED") {
        await leave();
        return;
      }
      setSigningOut(false);
      toast.error(t`Could not sign out. Try again.`);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      isPending={signingOut}
      onClick={() => void signOut()}
    >
      {!signingOut && <LogOutIcon aria-hidden />}
      <Trans>Sign out</Trans>
    </Button>
  );
}
