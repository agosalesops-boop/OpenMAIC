import { describe, expect, it } from 'vitest';

import { learnerTtsOverride } from '@/lib/store/learner-voice';

const SERVER_OPENAI = { 'openai-tts': {} };

describe('learnerTtsOverride', () => {
  it('turns voice on and moves to the server provider for a learner stuck on browser TTS', () => {
    const result = learnerTtsOverride(
      { ttsEnabled: false, ttsProviderId: 'browser-native-tts' },
      SERVER_OPENAI,
      { 'openai-tts': { isServerConfigured: true } },
    );
    expect(result.ttsEnabled).toBe(true);
    expect(result.ttsProviderId).toBe('openai-tts');
    expect(typeof result.ttsVoice).toBe('string');
  });

  it('keeps an already server-configured provider and only switches voice on', () => {
    const result = learnerTtsOverride(
      { ttsEnabled: false, ttsProviderId: 'openai-tts' },
      SERVER_OPENAI,
      { 'openai-tts': { isServerConfigured: true } },
    );
    expect(result).toEqual({ ttsEnabled: true });
  });

  it('changes nothing when voice is already on with a server provider', () => {
    expect(
      learnerTtsOverride({ ttsEnabled: true, ttsProviderId: 'openai-tts' }, SERVER_OPENAI, {
        'openai-tts': { isServerConfigured: true },
      }),
    ).toEqual({});
  });

  it('changes nothing when the server offers no voice provider', () => {
    expect(
      learnerTtsOverride({ ttsEnabled: false, ttsProviderId: 'browser-native-tts' }, {}, {}),
    ).toEqual({});
    expect(
      learnerTtsOverride({ ttsEnabled: false, ttsProviderId: 'browser-native-tts' }, undefined, {}),
    ).toEqual({});
  });

  it('ignores server providers that are force-disabled', () => {
    expect(
      learnerTtsOverride(
        { ttsEnabled: false, ttsProviderId: 'browser-native-tts' },
        { 'openai-tts': { disabled: true } },
        {},
      ),
    ).toEqual({});
  });
});
