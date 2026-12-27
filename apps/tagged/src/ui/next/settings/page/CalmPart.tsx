import { useEffect } from 'react';
import { Button } from '../../parts';
import { ALL_SITES, type Asked } from '../../perms';
import { Part, SaidBar, Tick } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import type { PageScreens } from '../kit';
import { useAccess } from './use-access';

const MANAGEMENT: Asked = { permissions: ['management'] };

/** Lighten pages, and pause extensions: the two low-power switches that need access. */
export const CalmPart: PageScreens['CalmPart'] = ({ transport, perms, settings, save }) => {
  const state = useRun();
  const { value, load } = useLoad(transport, 'calm.extensions');
  const allSites = useAccess(perms, ALL_SITES);
  useEffect(() => perms.onChange(() => void load()), [perms, load]);

  const toggle = (key: 'lightenPages' | 'pauseExtensions', what: Asked, on: boolean) => {
    // The question is this click: nothing is awaited before it.
    const asked = on ? perms.request(what) : Promise.resolve(true);
    void state.run(async () => {
      if (!(await asked)) return 'Chrome said no, so this stays off.';
      await save({ [key]: on });
      await load();
      return on ? 'On.' : 'Off.';
    });
  };
  const pick = (id: string, on: boolean) =>
    void state.run(async () => {
      const ids = (value?.extensions ?? []).filter((e) => e.picked && e.id !== id).map((e) => e.id);
      await transport.send('calm.pick', { ids: on ? [...ids, id] : ids });
      await load();
      return undefined;
    });
  const pausing = settings.pauseExtensions && value?.granted === true;

  return (
    <Part title="What low power may do">
      <Tick
        label="Lighten open pages in low power"
        hint="Stops animations, and videos without sound in tabs you have not looked at for 5 minutes. Asks for access to all sites; never used on private sites. Turning it off gives the access back unless something else uses it, and then checking links asks again."
        checked={settings.lightenPages && allSites === true}
        disabled={state.busy || allSites === undefined}
        onChange={(on) => toggle('lightenPages', ALL_SITES, on)}
      />
      <Tick
        label="Pause extensions I pick in low power"
        hint="Turns them back on afterward. Asks for permission first. If you remove Tagged while they are paused, turn them on yourself at chrome://extensions."
        checked={pausing}
        disabled={state.busy || !value}
        onChange={(on) => toggle('pauseExtensions', MANAGEMENT, on)}
      />
      {pausing
        ? value.extensions.map((e) => (
            <Tick
              key={e.id}
              label={e.name}
              hint={e.paused ? 'Paused now' : e.enabled ? undefined : 'Off'}
              checked={e.picked}
              disabled={state.busy}
              onChange={(on) => pick(e.id, on)}
            />
          ))
        : null}
      {value && value.paused > 0 ? (
        <div className="line" role="alert">
          <span>
            {value.granted
              ? 'Some extensions are paused now.'
              : 'Extensions Tagged paused are still off, and it may no longer turn them on. Turn the switch on again, or do it at chrome://extensions.'}
          </span>
          {value.granted ? (
            <Button
              disabled={state.busy}
              onClick={() =>
                void state.run(async () => {
                  const { paused } = await transport.send('calm.resume', {});
                  await load();
                  return paused ? `${paused} could not be turned back on.` : 'All are back on.';
                })
              }
            >
              Turn them on now
            </Button>
          ) : null}
        </div>
      ) : null}
      <SaidBar state={state} />
    </Part>
  );
};
