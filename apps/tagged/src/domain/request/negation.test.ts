/** Exceptions and negations: a request may never be read as the opposite of what it says. */
import { describe, expect, it } from 'vitest';
import {
  type Choice,
  canonicalChoice,
  decide,
  requestTask,
  ruleChoices,
  unusedWords,
} from './intent';

const brief = (c: Choice) =>
  [
    c.command,
    c.target,
    c.value,
    c.exclude ? `-${c.exclude}` : '',
    c.when,
    c.allWindows ? 'all' : '',
  ]
    .filter(Boolean)
    .join(' ');
const rules = (text: string) => ruleChoices(text).map(brief);

const choice = (more: Partial<Choice> & { command: Choice['command'] }): Choice => ({
  target: '',
  value: '',
  exclude: '',
  when: '',
  allWindows: false,
  ...more,
});

/** Phrasings the rules understand, with the only thing each may mean. */
const UNDERSTOOD: Array<[string, string]> = [
  ['close everything except github.com', 'close window -github.com'],
  ['close everything but github.com', 'close window -github.com'],
  ['close all but github.com', 'close window -github.com'],
  ['close all tabs except github.com', 'close window -github.com'],
  ['Close all my tabs except for github.com!', 'close window -github.com'],
  ['please close everything other than github.com', 'close window -github.com'],
  ['close all tabs apart from github.com', 'close window -github.com'],
  ['close everything besides the github.com tabs', 'close window -github.com'],
  ['close all tabs not on github.com', 'close window -github.com'],
  ['close everything but the ones from github.com', 'close window -github.com'],
  ['keep github.com, close the rest', 'close window -github.com'],
  ['keep github.com open and close everything else', 'close window -github.com'],
  ['stash everything except youtube.com', 'stash window -youtube.com'],
  ['suspend everything but youtube.com', 'suspend window -youtube.com'],
  ['close everything except github.com and youtube.com', 'close window -github.com,youtube.com'],
  ['close all but github', 'close window -github'],
  ['close everything except #work', 'close window -#work'],
  ['close everything except github.com in all windows', 'close window -github.com all'],
  ['close all but this', 'close others'],
  ['close everything except this tab', 'close others'],
  ['only close github.com', 'close site github.com'],
  ['close only the github.com tabs', 'close site github.com'],
];

describe('an understood exception', () => {
  it.each(UNDERSTOOD)('%s uses every word', (text) => {
    for (const c of ruleChoices(text)) expect(unusedWords(c, text)).toEqual([]);
  });
});

/** Phrasings the rules must not act on: nothing is better than a guess. */
const NOT_UNDERSTOOD = [
  "don't close github.com",
  'don’t close github.com',
  'dont close github.com',
  'do not close github.com',
  'never close github.com',
  'close github.com tabs but not the pinned ones',
  'close everything, but don’t touch github.com',
  'stop suspending github.com',
  "suspend tabs that aren't from youtube.com",
  'close all the non-github.com tabs',
  'close everything outside github.com',
  'close tabs unlike github.com',
  'close other tabs than github.com',
  'close all tabs, sparing github.com',
  'close github.com tabs, keep youtube.com',
  'leave github.com alone and tidy up',
  'close everything except the pinned ones',
  'snooze everything except github.com until tomorrow',
  'sort tabs but not github.com',
  "don't group my tabs",
  'close github.com tabs to the right',
  'close other github.com tabs',
  'close this github.com tab',
  'close the github.com tabs in the other window',
  'close tabs from github.com and youtube.com',
  'close youtube.com tabs that mention github',
  'close other youtube tabs',
  'order me a pizza',
];

describe('the rules', () => {
  it.each(UNDERSTOOD)('%s', (text, want) => {
    expect(rules(text)).toEqual([want]);
  });

  it.each(NOT_UNDERSTOOD)('does nothing for: %s', (text) => {
    expect(rules(text)).toEqual([]);
  });

  it('needs words for all windows', () => {
    expect(rules('close github.com tabs')).toEqual(['close site github.com']);
    expect(rules('close github.com tabs in all windows')).toEqual(['close site github.com all']);
    expect(rules('close github.com tabs everywhere')).toEqual(['close site github.com all']);
    expect(rules('close github.com tabs in all my windows')).toEqual(['close site github.com all']);
  });
});

const context = { tags: ['work'], workspaces: [], openTabs: 9 };
type Said = { command: string } & Record<string, unknown>;
const fromModel = (text: string, ...entries: Said[]) =>
  requestTask(text, context).parse({
    choices: entries.map((e) => choice(e as unknown as Choice)),
  }) ?? [];
const outcome = (text: string, ...entries: Said[]) => {
  const d = decide(text, fromModel(text, ...entries));
  return d.kind === 'none' ? 'none' : `${d.kind} ${d.choices.map(brief).join(' | ')}`;
};

const EXCEPT = 'close everything except github.com';
const right = choice({ command: 'close', target: 'window', exclude: 'github.com' });

describe('a model answer about an exception', () => {
  it.each<[string, Said]>([
    ['the inverted action', { command: 'close', target: 'site', value: 'github.com' }],
    ['a close of everything', { command: 'close', target: 'window' }],
    ['a close of the others', { command: 'close', target: 'others' }],
    ['a close to the right', { command: 'close', target: 'right' }],
    ['another command', { command: 'suspend', target: 'window', exclude: 'github.com' }],
    ['another exclusion', { command: 'close', target: 'window', exclude: 'youtube.com' }],
    ['a stash of everything', { command: 'stash', target: 'window' }],
    [
      'the site in every window',
      { command: 'close', target: 'site', value: 'github.com', allWindows: true },
    ],
  ])('is never taken when it is %s', (_, entry) => {
    const d = decide(EXCEPT, fromModel(EXCEPT, entry));
    expect(d.kind).not.toBe('none');
    expect(d.kind !== 'none' && d.choices).toEqual([right]);
  });

  it('asks, with the question, when the answer is the inverse', () => {
    const entry = { command: 'close', target: 'site', value: 'github.com' } as const;
    expect(decide(EXCEPT, fromModel(EXCEPT, entry))).toMatchObject({
      kind: 'ask',
      question: 'Close everything except github.com?',
      choices: [right],
    });
  });

  it('is taken when it uses the exclude parameter for the named site', () => {
    expect(outcome(EXCEPT, { command: 'close', target: 'window', exclude: 'github.com' })).toBe(
      'do close window -github.com'
    );
  });

  it('asks when it is one right answer and one wrong one', () => {
    expect(
      outcome(
        EXCEPT,
        { command: 'close', target: 'window', exclude: 'github.com' },
        { command: 'close', target: 'site', value: 'github.com' }
      )
    ).toBe('ask close window -github.com');
  });

  it.each([
    "don't close github.com",
    'do not suspend youtube.com',
    'close github.com tabs but not the pinned ones',
    'close github.com tabs, keep youtube.com',
  ])('gets no say at all in: %s', (text) => {
    for (const entry of [
      { command: 'close', target: 'site', value: 'github.com' },
      { command: 'close', target: 'window', exclude: 'github.com' },
      { command: 'suspend', target: 'site', value: 'youtube.com' },
    ]) {
      expect(outcome(text, entry)).toBe('none');
    }
  });

  it('asks about a wording the rules only half know', () => {
    const text = 'get rid of everything except github.com';
    expect(outcome(text, { command: 'close', target: 'window', exclude: 'github.com' })).toBe(
      'do close window -github.com'
    );
    expect(outcome(text, { command: 'close', target: 'site', value: 'github.com' })).toBe(
      'ask close window -github.com'
    );
  });
});

/** "Except" in words a list of exception words can miss. The named site is never closed. */
const SAID_OTHERWISE = [
  'close all tabs save github.com',
  'close everything bar github.com',
  'close all tabs, saving github.com',
  'close all tabs, github.com stays',
  'close everything and let github.com remain',
  'close everything, github.com untouched',
  'close all tabs, omitting github.com',
  'close everything, I still need github.com',
  'close everything, I still need github',
];

describe('an exception said another way', () => {
  it.each(SAID_OTHERWISE)('never closes the named site: %s', (text) => {
    const inverse = { command: 'close', target: 'site', value: 'github.com' };
    expect(rules(text)).toEqual([]);
    expect(outcome(text, inverse)).not.toMatch(/^do close site/);
  });

  it('never takes a number for a name', () => {
    expect(rules('close all but 3 tabs')).toEqual([]);
  });

  it('still lets a model close what "everything from" names', () => {
    for (const text of [
      'get rid of everything from youtube.com',
      'get rid of all the youtube.com tabs',
    ]) {
      expect(outcome(text, { command: 'close', target: 'site', value: 'youtube.com' })).toBe(
        'do close site youtube.com'
      );
    }
  });
});

describe('a model answer about anything else', () => {
  const text = 'close github.com tabs';
  it('cannot reach further than the words', () => {
    expect(
      outcome(text, { command: 'close', target: 'site', value: 'github.com', allWindows: true })
    ).toBe('do close site github.com');
    for (const entry of [
      { command: 'close', target: 'others' },
      { command: 'close', target: 'right' },
      { command: 'stash', target: 'window' },
      { command: 'suspend', target: 'this-tab' },
      { command: 'close', target: 'site', value: 'youtube.com' },
      { command: 'close', target: 'window', exclude: 'github.com' },
    ]) {
      // Dropped: the rules answer instead.
      expect(outcome(text, entry), JSON.stringify(entry)).toBe('do close site github.com');
    }
  });

  it('cannot add an exception the words do not have', () => {
    const entry = { command: 'stash', target: 'window', exclude: 'github' };
    expect(fromModel('stash my github window', entry)).toEqual([]);
  });

  it('gets no say about another window than this one', () => {
    const entry = { command: 'close', target: 'site', value: 'github.com' };
    expect(outcome('close the github.com tabs in the second window', entry)).toBe('none');
  });

  it('takes all windows only for words that say so', () => {
    for (const words of ['in all windows', 'in every window', 'everywhere', 'across all windows']) {
      expect(
        outcome(`close github.com tabs ${words}`, {
          command: 'close',
          target: 'site',
          value: 'github.com',
          allWindows: true,
        })
      ).toBe('do close site github.com all');
    }
  });

  it('cannot name a site the words do not', () => {
    for (const [words, site] of [
      ['suspend tabs', 't.co'],
      ['close the old stuff', 'close.com'],
      ['rest my git tabs', 'it.com'],
    ] as const) {
      expect(fromModel(words, { command: 'suspend', target: 'site', value: site })).toEqual([]);
    }
    expect(
      fromModel('rest github', { command: 'suspend', target: 'site', value: 'github.com' })
    ).toHaveLength(1);
  });

  it('falls back to the rules when it returns nothing usable', () => {
    for (const answer of [undefined, []]) {
      expect(decide('suspend github.com tabs', answer)).toMatchObject({
        kind: 'do',
        withoutAi: true,
      });
    }
  });
});

it('keeps an exclusion, or drops the whole choice', () => {
  for (const bad of [
    { command: 'close', target: 'site', value: 'a.com', exclude: 'b.com' },
    { command: 'close', target: 'others', exclude: 'b.com' },
    { command: 'tidy', exclude: 'b.com' },
    { command: 'close', target: 'window' },
    { command: 'close', target: 'window', exclude: 7 },
  ]) {
    expect(canonicalChoice(bad), JSON.stringify(bad)).toBeUndefined();
  }
});

/** "Only close X" means X's tabs. Asking to keep X would be the opposite. */
describe('only X is never read as everything except X', () => {
  const site = 'close site youtube.com';
  const inverses: Said[] = [
    { command: 'close', target: 'others' },
    { command: 'close', target: 'right' },
    { command: 'close', target: 'window', exclude: 'youtube.com' },
    { command: 'close', target: 'window' },
  ];
  const offered = (text: string, entry: Said) => {
    const d = decide(text, fromModel(text, entry));
    return d.kind === 'none' ? [] : d.choices.map(brief);
  };

  it.each([
    'only close youtube.com',
    'just close youtube.com',
    'close only youtube.com',
    'close just youtube.com',
    'Only close the youtube.com tabs.',
    'please just close youtube.com',
    'can you just close the youtube.com tabs?',
    'only close youtube.com in all windows',
  ])('%s', (text) => {
    const want = text.includes('all windows') ? `${site} all` : site;
    expect(rules(text)).toEqual([want]);
    for (const entry of inverses) {
      const d = decide(text, fromModel(text, entry));
      expect(offered(text, entry), JSON.stringify(entry)).toEqual([want]);
      expect(d.kind === 'ask' ? d.question : '').not.toMatch(/except/);
    }
  });

  it('asks about the named tabs', () => {
    const text = 'only close youtube.com';
    expect(decide(text, fromModel(text, inverses[0] as Said))).toMatchObject({
      kind: 'ask',
      question: 'Close the youtube.com tabs?',
    });
  });

  it.each([
    'just close youtube',
    'only close youtube',
    'close only youtube',
    'i just want to close youtube',
    'close youtube.com only',
    'i only want youtube.com closed',
    'just close youtube.com and github.com',
  ])('offers nothing that keeps it: %s', (text) => {
    for (const entry of inverses.slice(0, 3)) {
      expect(offered(text, entry).join(' '), JSON.stringify(entry)).not.toMatch(/others|right|-/);
    }
  });

  it('still takes the named site from a model for a bare name', () => {
    const entry = { command: 'close', target: 'site', value: 'youtube' } as const;
    expect(offered('just close youtube', entry)).toEqual(['close site youtube']);
  });

  it('leaves "just" alone when the words do ask for the others', () => {
    for (const text of ['just close the other tabs', 'just close the rest']) {
      expect(offered(text, inverses[0] as Said), text).toEqual(['close others']);
    }
    expect(offered('just close the tabs to the right', inverses[1] as Said)).toEqual([
      'close right',
    ]);
    expect(rules('close everything except youtube.com')).toEqual(['close window -youtube.com']);
    expect(offered('just close everything except youtube.com', inverses[2] as Said)).toEqual([
      'close window -youtube.com',
    ]);
  });
});
