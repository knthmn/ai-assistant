import { Trans } from "@lingui/react/macro";

import { SettingsSection } from "@/components/settings";

import { SignOutButton } from "./SignOutButton";

export function AccountSection() {
  return (
    <SettingsSection
      title={<Trans>Account</Trans>}
      description={<Trans>Sign out of the app on this device.</Trans>}
    >
      <div>
        <SignOutButton />
      </div>
    </SettingsSection>
  );
}
