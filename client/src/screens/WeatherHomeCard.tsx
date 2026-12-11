/**
 * Weather home card — current conditions from Home Assistant (Tempest or any weather entity).
 * Styled for a crystalline, Fortress of Solitude look.
 *
 * Expects the panel's weather data (MapWeather). The parent can fetch /api/panel
 * or we can extend /api/home later. For now, this component accepts weather as prop
 * or can be wired to fetch it.
 */
import type { MapWeather } from '../api.ts';
import { currentWeather } from '../wall/weather/sky.ts';
import { Icon } from '../icons.tsx';

type Props = {
  weather?: MapWeather | null;
  now?: Date;
  /** Optional: fetch if not provided */
  onRefresh?: () => void;
};

export function WeatherHomeCard({ weather, now = new Date() }: Props) {
  const sky = currentWeather(weather ?? undefined, now);
  if (!sky) {
    return (
      <section className="home-sheet home-weather home-weather-empty" aria-label="Weather">
        <p className="home-weather-label">Weather</p>
        <p className="home-weather-muted">No reading available</p>
      </section>
    );
  }

  const temp = sky.temperature ?? '—';
  const condition = sky.word;
  const age = sky.kind === 'old' ? sky.age : null;

  return (
    <section className="home-sheet home-weather" aria-label={`Weather: ${condition}, ${temp}`}>
      <div className="home-weather-crystal" aria-hidden="true" />
      <p className="home-weather-label">
        <Icon name="cloud" /> Current conditions
      </p>
      <div className="home-weather-main">
        <div className="home-weather-temp">{temp}</div>
        <div className="home-weather-cond">{condition}</div>
      </div>
      {age ? <p className="home-weather-age">{age}</p> : null}
      {/* Extend with humidity / wind if MapWeather is expanded later */}
    </section>
  );
}
