import type { BisibilityClient, MeasurementPolicy, ProjectId } from "@bisibility/sdk";
import { CliError, type CommandContext, promptForConfirmation, yesNo } from "../context.js";
import { renderJson, renderKeyValues } from "../format.js";
import { type ParsedArgs, getStringFlag, hasFlag } from "../parser.js";

type Windows = Pick<MeasurementPolicy, "cadence_grace_ms" | "manual_ttl_ms">;

/** Undefined keeps the stored window; `unset` clears it. */
function windowFlag(args: ParsedArgs, flag: string) {
  const value = getStringFlag(args, flag);
  if (value === undefined) return undefined;
  if (value === "unset") return null;
  const milliseconds = Number(value);
  if (value.trim() === "" || !Number.isSafeInteger(milliseconds) || milliseconds < 0) {
    throw new CliError(`--${flag} must be a whole number of milliseconds, or unset.`);
  }
  return milliseconds;
}

function windowRows(windows: Windows): [string, string | number][] {
  return [
    ["manual ttl ms", windows.manual_ttl_ms ?? "unset"],
    ["cadence grace ms", windows.cadence_grace_ms ?? "unset"],
  ];
}

async function confirmSave(ctx: CommandContext, projectId: ProjectId, epoch: string) {
  if (hasFlag(ctx.args, "yes")) return;
  const ask = ctx.deps.confirm ?? promptForConfirmation;
  const answer = await ask("Save this measurement policy?");
  if (answer === undefined) {
    throw new CliError(
      `Saving the measurement policy needs confirmation. Review the change above, then run the command again for project ${projectId} with --expected-policy-epoch ${epoch} --yes.`,
    );
  }
  if (!answer) throw new CliError("Measurement policy change cancelled. Nothing was changed.");
}

export async function measurementPolicy(
  ctx: CommandContext,
  client: BisibilityClient,
  projectId: ProjectId,
) {
  // These flags prevent a write in other commands. Here an ignored one would save the change.
  for (const flag of ["dry-run", "preview"]) {
    if (hasFlag(ctx.args, flag)) {
      throw new CliError(
        `--${flag} is not supported here. Run the command without --yes to review the change first.`,
      );
    }
  }
  const manualTtl = windowFlag(ctx.args, "manual-ttl-ms");
  const cadenceGrace = windowFlag(ctx.args, "cadence-grace-ms");
  const policy = await client.projects.measurementPolicy.get(projectId);
  if (manualTtl === undefined && cadenceGrace === undefined) {
    return hasFlag(ctx.args, "json")
      ? renderJson(policy)
      : renderKeyValues([
          ["project", policy.project_id],
          ["state", policy.state],
          ...windowRows(policy),
          ["can be changed", yesNo(policy.project_writable)],
          ["policy epoch", policy.policy_epoch],
        ]);
  }
  if (policy.policy_epoch === null) {
    throw new CliError(
      `The measurement policy cannot be changed now (state: ${policy.state}). Try again later.`,
    );
  }
  const expectedEpoch = getStringFlag(ctx.args, "expected-policy-epoch");
  if (expectedEpoch !== undefined && expectedEpoch !== policy.policy_epoch) {
    throw new CliError(
      `The measurement policy changed since you reviewed it (policy epoch ${policy.policy_epoch}). Nothing was changed. Review it again.`,
    );
  }
  const windows: Windows = {
    cadence_grace_ms: cadenceGrace === undefined ? policy.cadence_grace_ms : cadenceGrace,
    manual_ttl_ms: manualTtl === undefined ? policy.manual_ttl_ms : manualTtl,
  };
  ctx.progress(
    `Current measurement policy:\n${renderKeyValues(windowRows(policy))}New measurement policy:\n${renderKeyValues(windowRows(windows))}`,
  );
  await confirmSave(ctx, projectId, policy.policy_epoch);
  const result = await client.projects.measurementPolicy.configure(projectId, {
    ...windows,
    confirmed: true,
    expected_policy_epoch: policy.policy_epoch,
  });
  return hasFlag(ctx.args, "json")
    ? renderJson(result)
    : renderKeyValues([
        ["project", result.project_id],
        ["state", result.state],
        ["changed", yesNo(result.changed)],
        ...windowRows(windows),
        ["policy epoch", result.policy_epoch],
      ]);
}
