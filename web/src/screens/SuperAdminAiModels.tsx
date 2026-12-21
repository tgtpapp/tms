import { useCallback, useEffect, useState } from 'react';
import { listPlatformAiModels, savePlatformAiModel, type PlatformAiModel } from '../lib/superAdmin';

const empty = {
  provider: 'gemini',
  model_id: '',
  capability: 'text' as PlatformAiModel['capability'],
  free_tier: false,
  enabled: false,
  fallback_priority: 100,
  free_source_url: null as string | null,
  free_verified_by: null as string | null,