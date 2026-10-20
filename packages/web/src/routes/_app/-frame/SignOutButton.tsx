import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { LogOutIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { client } from "@/lib/orpc";

export function SignOutButton() {
  const [signingOut, setSigningOut] = useState(false);
  const { t } = useLingui();

  async function signOut() {
    setSigningOut(true);
    try {
      await client.auth.signOut();
      window.location.assign("/login");
    } catch (error) {
      if (error instanceof ORPCError && error.code === "UNAUTHORIZED") {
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
      variant="ghost"
      size="lg"
      className="h-11 w-full justify-start"
      isPending={signingOut}
      onClick={() => void signOut()}
    >
      {!signingOut && <LogOutIcon aria-hidden />}
      <Trans>Sign out</Trans>
    </Button>
  );
}
