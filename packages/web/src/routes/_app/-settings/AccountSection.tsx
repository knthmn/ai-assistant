import { Trans } from "@lingui/react/macro";

import { PageSection } from "@/components/layout/section";

import { SignOutButton } from "./SignOutButton";

export function AccountSection() {
  return (
    <PageSection
      title={<Trans>Account</Trans>}
      description={<Trans>Sign out of the app on this device.</Trans>}
    >
      <div>
        <SignOutButton />
      </div>
    </PageSection>
  );
}
