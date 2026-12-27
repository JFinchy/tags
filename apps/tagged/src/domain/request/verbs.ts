/** Whether typed words start as something the "own words" screen can do. Small: every opening loads it. */
export const startsAsRequest = (text: string): boolean =>
  /^\s*(close|save|stash|suspend|sleep|group|tag|snooze|read|mute)\s+\S/i.test(text);
