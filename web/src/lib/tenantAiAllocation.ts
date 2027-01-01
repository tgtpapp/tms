export interface TenantAiAllocationState {
  models: string[];
  allocated: boolean;
  selectedModel: string;
}

export function resolveTenantAiAllocation(
  policyEnabled: boolean,
  allowedModels: unknown,
  currentModel: string,
): TenantAiAllocationState {
  const models = Array.isArray(allowedModels)
    ? [...new Set(allowedModels.filter((value): value is string => typeof value === 'string')
      .map((value) => value.trim()).filter(Boolean))]
    : [];
  return {
    models,
    allocated: policyEnabled && models.length > 0,
    selectedModel: models.includes(currentModel) ? currentModel : (models[0] ?? ''),
  };
}

export function isTenantAiModelAllowed(
  model: string,
  allowedModels: string[],
  loading = false,
): boolean {
  return !loading && Boolean(model.trim()) && allowedModels.includes(model);
}
