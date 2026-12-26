// What cookie-banner button labels mean: used by the general "manage settings" route and by the
// AI banner helper's safety check, which must never let a model click anything that accepts.

const ACCEPTS = /\b(accept|agree|allow|consent|got it|okay|continue|yes)\b|^ok$/i;
/** Labels that contain an accepting word but still give the least consent. */
const STILL_PRIVATE = /\b(without|do not|don't|only|necessary|essential|required|selected|selection)\b/i;

const normalise = (label: string): string => label.replace(/\s+/g, " ").trim();

/** True for labels that would give consent: "Accept all", "Allow cookies", "Consent", "OK". */
export function isAcceptLabel(label: string): boolean {
  const text = normalise(label);
  return ACCEPTS.test(text) && !STILL_PRIVATE.test(text);
}

/** "Manage options", "Cookie settings", "Customise": the way into a banner's choices. */
export const SETTINGS_LABEL = /^(manage|customi[sz]e|configure|cookie settings|cookies settings|privacy settings|settings|preferences|more options|options|set preferences|manage (options|settings|preferences|cookies|choices)|show (purposes|details|options)|let me choose)\b/i;

/** Saves whatever is currently selected: "Save settings", "Confirm choices", "Allow selection". */
export const SAVE_LABEL = /^(save|confirm|submit|apply|done|allow selection|accept selected|accept (my )?selection|save (and|&) (exit|close)|confirm (my )?(choices|selection))\b/i;

export function isSettingsLabel(label: string): boolean {
  const text = normalise(label);
  return text.length <= 40 && SETTINGS_LABEL.test(text) && !isAcceptLabel(text);
}

export function isSaveLabel(label: string): boolean {
  const text = normalise(label);
  return text.length <= 40 && SAVE_LABEL.test(text) && (!isAcceptLabel(text) || /selected|selection/i.test(text)) && !/\ball\b/i.test(text);
}
