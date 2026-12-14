/**
 * WEATHER (the dock's third door): the weather the house already reads from Home
 * Assistant, on one screen that never scrolls. Left: right now (the sky, the
 * temperature, today's high and low) over the radar. Right: the days ahead (as many as the house has, up to ten, in a grid that fits them).
 *
 * Nothing here asks the internet. The sky and the days come from the panel the wall
 * already holds (`blocks.map.weather`, lane D3, with its two-hour rule: stale weather is
 * never called current, an old forecast is not shown). The radar is a picture the
 * server keeps (`server/modules/map/radar.ts`); with no radar set up its card is
 * not drawn, and the picture that fails to load says so in words.
 */
import { useEffect, useState } from 'react';
import { api, type MapWeather } from '../../api.ts';
import type { WallPanel } from '../contract.ts';
import { houseDay } from '../home/header.ts';
import { KitPicture } from '../kit/KitPicture.tsx';
import { WallViewBar } from '../views/WallViewBar.tsx';
import { currentWeather, forecastFor, WEATHER_MAX_AGE_MS } from './sky.ts';
import { agoWords, dayLabels, gridShape } from './view-words.ts';
import './wall-weather-view.css';

const RADAR_POLL_MS = 60_000;
const CLOCK_MS = 60_000;

function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), CLOCK_MS);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** The radar card: a small tile, or (`big`) the whole page under the bar, with the wide regional picture when the server has one. Tapping the picture flips between the two. */
function Radar({ now, big, onBig }: { now: Date; big: boolean; onBig: (big: boolean) => void }) {
  const [status, setStatus] = useState<{ on: boolean; at: string | null; ok: boolean; wide: boolean } | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => api.panelRadarStatus().then((s) => { if (live) setStatus(s); }).catch(() => { if (live) setStatus((held) => (held ? { ...held, ok: false } : null)); });
    read();
    const id = setInterval(read, RADAR_POLL_MS);
    return () => { live = false; clearInterval(id); };
  }, []);
  if (!status?.on) return null;
  const version = status.at ?? 'none';
  const age = status.at ? now.getTime() - Date.parse(status.at) : null;
  const shown = status.ok && status.at !== null && broken !== version;
  return (
    <section className="wx-card wx-radar" aria-label="Radar" data-big={big ? '' : undefined}>
      <div className="wx-radarhead">
        <h3>RADAR</h3>
        {shown ? (
          <button type="button" className="wx-size" onClick={() => onBig(!big)}>{big ? 'Shrink ↙' : 'Tap to enlarge'}</button>
        ) : null}
      </div>
      {shown ? (
        <button type="button" className="wx-map" aria-label={big ? 'Shrink the radar back to the tile' : 'Enlarge the radar'} onClick={() => onBig(!big)}>
          <img src={`/api/panel/m/map/radar?v=${encodeURIComponent(version)}${big && status.wide ? '&size=wide' : ''}`} alt="Radar loop for the area" draggable={false} onError={() => setBroken(version)} />
        </button>
      ) : <div className="wx-map"><p>Radar is not answering. It will come back on its own.</p></div>}
      {shown && age !== null ? <p className="wx-age">Picture taken {agoWords(age)}</p> : null}
    </section>
  );
}

export function WallWeather({ panel, onHome }: { panel: WallPanel; onHome: () => void }) {
  const weather: MapWeather | undefined = panel.blocks.map?.weather;
  const now = useClock();
  const [big, setBig] = useState(false);
  const today = houseDay(now);
  const sky = currentWeather(weather, now);
  const days = (weather?.forecast ?? []).map((entry) => forecastFor(weather, entry.day, now)).filter((d): d is NonNullable<typeof d> => d !== null);
  const shape = gridShape(days.length);
  const todaySky = days.find((d) => d.day === today) ?? null;
  const observed = weather?.now?.observed_at ? Date.parse(weather.now.observed_at) : NaN;
  const age = Number.isFinite(observed) ? now.getTime() - observed : null;
  return (
    <div className="wx-page">
      <WallViewBar door="weather" onHome={onHome} />
      <div className="wall-view-body wx-body" data-radar={big ? 'big' : undefined}>
        <div className="wx-left">
          <section className="wx-card wx-now" aria-label="Right now">
            {sky ? (
              <>
                {sky.mark ? <KitPicture place="wx" name={sky.mark} on="card" size={150} /> : null}
                <div className="wx-nowtxt">
                  <h3>RIGHT NOW</h3>
                  {sky.temperature ? <div className="wx-temp">{sky.temperature}</div> : null}
                  <div className="wx-word">{sky.word}</div>
                  {todaySky && (todaySky.high || todaySky.low) ? <p className="wx-hl">{[todaySky.high ? `High ${todaySky.high}` : '', todaySky.low ? `Low ${todaySky.low}` : ''].filter(Boolean).join(' · ')}</p> : null}
                  {age !== null && age > 5 * 60_000 ? <p className="wx-age">{age > WEATHER_MAX_AGE_MS ? 'Old reading · ' : ''}Updated {agoWords(age)}</p> : null}
                </div>
              </>
            ) : <p className="wx-empty">The weather is not answering right now.</p>}
          </section>
          <Radar now={now} big={big} onBig={setBig} />
        </div>
        <section className="wx-card wx-next" aria-label="The days ahead">
          <h3>{days.length === 1 ? 'TODAY' : `THE NEXT ${days.length} DAYS`}</h3>
          {days.length ? (
            <ul className="wx-grid" style={{ gridTemplateColumns: `repeat(${shape.cols}, 1fr)`, gridTemplateRows: `repeat(${shape.rows}, 1fr)` }} data-big={shape.big ? '' : undefined}>
              {days.slice(0, 10).map((d) => {
                const { name, date } = dayLabels(d.day, today);
                return (
                  <li key={d.day} className="wx-day" data-today={d.day === today ? '' : undefined} aria-label={`${name === 'TODAY' ? 'Today' : name} ${date}: ${d.label}`}>
                    <b>{name}</b>
                    <small>{date}</small>
                    {d.mark ? <KitPicture place="wx" name={d.mark} on="card" size={shape.big ? 132 : 96} /> : <span className="wx-nomark" aria-hidden="true" />}
                    <span className="hi">{d.high ?? '–'}</span>
                    <span className="lo">{d.low ?? '–'}</span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="wx-empty">No forecast right now.</p>}
        </section>
      </div>
    </div>
  );
}
