import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { LogOutIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { client } from "@/lib/orpc";

import { signOutChatSession } from "../-chat/chatSession";

export function SignOutButton() {
  const [signingOut, setSigningOut] = useState(false);
  const { t } = useLingui();

  async function signOut() {
    setSigningOut(true);
    try {
      await client.auth.signOut();
      signOutChatSession();
      window.location.assign("/login");
    } catch (error) {
      if (error instanceof ORPCError && error.code === "UNAUTHORIZED") {
        signOutChatSession();
        window.location.assign("/login");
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
