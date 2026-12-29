import { Trans } from "@lingui/react/macro";

import { SettingsSection } from "./SettingsList";
import { SignOutButton } from "./SignOutButton";

export function AccountSection() {
  return (
    <SettingsSection title={<Trans>Account</Trans>}>
      <div className="border-t pt-4 pointer-coarse:[&_button]:min-h-11">
        <SignOutButton />
      </div>
    </SettingsSection>
  );
}
