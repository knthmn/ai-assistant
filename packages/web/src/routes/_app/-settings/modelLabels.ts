import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { ModelTier, ThinkingLevel } from "@/definitions/models.defn";

export const tierLabels: Record<ModelTier, MessageDescriptor> = {
  small: msg`Small`,
  medium: msg`Medium`,
  large: msg`Large`,
};

export const thinkingLabels: Record<ThinkingLevel, MessageDescriptor> = {
  off: msg`Off`,
  minimal: msg`Minimal`,
  low: msg`Low`,
  medium: msg`Medium`,
  high: msg`High`,
  xhigh: msg`Extra high`,
  max: msg`Maximum`,
};
