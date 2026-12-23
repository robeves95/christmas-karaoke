// What the announcer says until somebody edits it. [Square brackets] are stage directions for ElevenLabs v3 and v4.
import type { Announcer, LineKind } from '../shared/types.ts';

export const MODELS = [
  { id: 'eleven_v4', name: 'Eleven v4 (most expressive)' },
  { id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo' },
  { id: 'eleven_v3', name: 'Eleven v3' },
  { id: 'eleven_multilingual_v2', name: 'Multilingual v2' },
];
export const CAMP = '[flamboyant game show announcer]';

/** Call-ups stop just before the name, which is joined on the end. They suit one singer or two. */
export const LINES: Record<LineKind, string[]> = {
  callup: [
    `[shouting] ${CAMP} Ladies and gentlemen, boys and girls! Put down the Quality Street, and make some NOISE for...`,
    `[shouting] ${CAMP} Right then, my darlings! Hands together, sprouts DOWN, and give a great big Christmas welcome to...`,
    `[gasps] ${CAMP} Ooh, hold on to your paper hats! [shouting] Coming to the stage right now, it's the FABULOUS...`,
    `[dramatically] ${CAMP} They said it couldn't be done. [mischievously] They said it SHOULDN'T be done. [shouting] But here it comes anyway! It's...`,
    `[gasps] ${CAMP} Is it Mariah Carey? [sarcastic] No, love, she was busy. [shouting] It's even BETTER! Please welcome...`,
    `[breathless] ${CAMP} Fresh from a sell-out tour of the kitchen! [shouting] The shower's loss is OUR gain! It's...`,
    `[shouting] ${CAMP} Sequins at the ready! All the way from that sofa over there, it's the sensational...`,
    `[shouting] ${CAMP} Would the following megastar talent please report to the microphone! [mischievously] And no hiding in the loo! [shouting] It's time for...`,
  ],
  again: [
    `[mischievously] ${CAMP} Did you hear me at the back? [shouting] I'll say it AGAIN!`,
    `[laughs] ${CAMP} Ooh, I enjoyed that. [shouting] One more time!`,
    `[sarcastic] ${CAMP} Some of you were talking. [shouting] Once more, with FEELING!`,
    `[shouting] ${CAMP} And again, for everybody by the cheeseboard!`,
  ],
  applause: [
    `[shouting] ${CAMP} What a PERFORMANCE! Give them a huge round of applause!`,
    `[gasps] ${CAMP} Ooh, I've got goosebumps! [shouting] Come on, everybody, hands together! LOUDER!`,
    `[shouting] ${CAMP} Sensational! Stunning! Show-stopping! Let's HEAR it for them!`,
    `[breathless] ${CAMP} Oh, I need a sit down after that! [shouting] Big round of applause, please!`,
    `[sarcastic] ${CAMP} Well! That was... definitely singing. [shouting] Give them a round of applause!`,
    `[sarcastic] ${CAMP} And some of those notes were even in the right order! [shouting] Make some NOISE for them!`,
    `[gasps] ${CAMP} What a performance! [whispers] No idea what the tune was meant to be. [shouting] But give it UP for them!`,
    `[warmly] ${CAMP} So brave. [sarcastic] SO brave. [shouting] Big round of applause, everybody!`,
    `[sighs] ${CAMP} And somewhere, the original artist has just shed a single tear. [shouting] Put your hands TOGETHER!`,
    `[sarcastic] ${CAMP} Don't give up the day job, my darlings! [laughs] I'm joking! [shouting] Round of applause!`,
    `[shouting] ${CAMP} Ten out of ten! [mischievously] For confidence. [shouting] Let's hear it for them!`,
    `[excited] ${CAMP} Next stop, Wembley! [sarcastic] The car park. [shouting] Give them a great big cheer!`,
  ],
};
export function emptyAnnouncer(): Announcer {
  return {
    enabled: true, voiceId: null, voiceName: null, modelId: MODELS[0].id, callUpTwice: true, applauseTwice: true, names: {},
    lines: (Object.keys(LINES) as LineKind[]).flatMap((kind) => LINES[kind].map((text, i) => ({ id: `${kind}-${i + 1}`, kind, text, audio: null }))),
  };
}
