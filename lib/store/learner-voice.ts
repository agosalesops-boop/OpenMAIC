import { DEFAULT_TTS_VOICES } from '@/lib/audio/constants';
import type { BuiltInTTSProviderId, TTSProviderId } from '@/lib/audio/types';

/**
 * Voice settings a learner's browser must take from the server.
 *
 * Learners have no Settings page, so a browser whose one-time auto-setup ran
 * before a server voice key existed would otherwise stay silent for good.
 * When the server offers a (non-disabled) TTS provider: switch voice on, and
 * move to that provider if the current one is not server-configured.
 * Pure, so it can be unit-tested without the store.
 */
export function learnerTtsOverride(
  current: { ttsEnabled: boolean; ttsProviderId: TTSProviderId },
  serverTts: Record<string, { disabled?: boolean }> | undefined,
  ttsConfig: Partial<Record<string, { isServerConfigured?: boolean }>>,
): { ttsProviderId?: TTSProviderId; ttsVoice?: string; ttsEnabled?: true } {
  const serverIds = Object.entries(serverTts ?? {})
    .filter(([, info]) => !info?.disabled)
    .map(([id]) => id) as TTSProviderId[];
  if (serverIds.length === 0) return {};
  const result: { ttsProviderId?: TTSProviderId; ttsVoice?: string; ttsEnabled?: true } = {};
  if (!ttsConfig[current.ttsProviderId]?.isServerConfigured) {
    result.ttsProviderId = serverIds[0];
    result.ttsVoice = DEFAULT_TTS_VOICES[serverIds[0] as BuiltInTTSProviderId] || 'default';
  }
  if (!current.ttsEnabled) result.ttsEnabled = true;
  return result;
}
