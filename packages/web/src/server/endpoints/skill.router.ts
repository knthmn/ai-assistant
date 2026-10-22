import * as z from "zod";

import {
  SkillDeleteInput,
  SkillDetailDto,
  SkillListDto,
  SkillReadInput,
} from "@/definitions/skill.defn";
import { authedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const SKILL_NOT_FOUND = { status: 404, message: "The skill does not exist" };

export const skillRouter = {
  list: authedProcedure
    .output(SkillListDto)
    .handler(({ context }) => context.cradle.skill.list()),
  read: authedProcedure
    .errors({ SKILL_NOT_FOUND })
    .input(SkillReadInput)
    .output(SkillDetailDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.skill.read(input.source, input.name),
        errors,
      ),
    ),
  delete: authedProcedure
    .errors({ SKILL_NOT_FOUND })
    .input(SkillDeleteInput)
    .output(z.void())
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(await context.cradle.skill.delete(input.name), errors);
    }),
};
