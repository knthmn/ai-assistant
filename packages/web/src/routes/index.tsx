import { Trans } from "@lingui/react/macro";
import { createFileRoute } from "@tanstack/react-router";

import { BaseContainer } from "@/components/ui/base-container";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const Route = createFileRoute("/")({
  component: HomePage,
});

function HomePage() {
  return (
    <BaseContainer className="flex min-h-svh items-center justify-center py-12">
      <Card className="w-full max-w-2xl border shadow-sm">
        <CardHeader>
          <CardTitle className="text-3xl">
            <Trans>AI Assistant</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground">
            <Trans>A self-hosted personal AI assistant.</Trans>
          </p>
        </CardContent>
      </Card>
    </BaseContainer>
  );
}
