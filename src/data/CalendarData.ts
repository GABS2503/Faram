export type Season = 'Spring' | 'Summer' | 'Fall' | 'Winter';

export interface SeasonPalette {
  grassColor: string;
  foliageTint: string;
  waterShallow: string;
  waterDeep: string;
  baseSnowCover: number;
  accentHex: string;
}

export interface CalendarEventEntry {
  season: Season;
  day: number;
  title: string;
  type: 'festival' | 'birthday';
}

export const SEASONS_ORDER: readonly Season[] = ['Spring', 'Summer', 'Fall', 'Winter'];

export const SEASON_PALETTES: Record<Season, SeasonPalette> = {
  Spring: {
    grassColor: '#78b856',
    foliageTint: '#a6e079',
    waterShallow: '#68d4cf',
    waterDeep: '#247ba0',
    baseSnowCover: 0.0,
    accentHex: '#7bc96f',
  },
  Summer: {
    grassColor: '#5da145',
    foliageTint: '#7ec850',
    waterShallow: '#48cae4',
    waterDeep: '#0077b6',
    baseSnowCover: 0.0,
    accentHex: '#f2c14e',
  },
  Fall: {
    grassColor: '#b58d3d',
    foliageTint: '#e07a38',
    waterShallow: '#5fa8a6',
    waterDeep: '#2a5c73',
    baseSnowCover: 0.0,
    accentHex: '#e87a3e',
  },
  Winter: {
    grassColor: '#9fb3ad',
    foliageTint: '#cfe0dc',
    waterShallow: '#7aa7b8',
    waterDeep: '#2b4c65',
    baseSnowCover: 0.85,
    accentHex: '#8ecae6',
  },
};

export const SEASON_ELIGIBLE_CROPS: Record<Season, string[]> = {
  Spring: ['Turnip', 'Strawberry', 'Potato', 'Cauliflower', 'Tulip'],
  Summer: ['Tomato', 'Corn', 'Blueberry', 'Melon', 'Sunflower'],
  Fall: ['Pumpkin', 'Eggplant', 'Cranberry', 'Yam', 'Sweet Gem'],
  Winter: ['Winter Root', 'Crystal Fruit', 'Snow Yam', 'Holly'],
};

export const CALENDAR_EVENTS: readonly CalendarEventEntry[] = [
  { season: 'Spring', day: 4, title: 'Pippa (Baker) Birthday', type: 'birthday' },
  { season: 'Spring', day: 13, title: 'Egg & Blossom Festival', type: 'festival' },
  { season: 'Spring', day: 22, title: 'Rowan (Carpenter) Birthday', type: 'birthday' },
  { season: 'Summer', day: 7, title: 'Marina (Fisher) Birthday', type: 'birthday' },
  { season: 'Summer', day: 11, title: 'Pier Luau & Cookout', type: 'festival' },
  { season: 'Summer', day: 24, title: 'Dr. Clara (Clinic) Birthday', type: 'birthday' },
  { season: 'Fall', day: 9, title: 'Garrick (Blacksmith) Birthday', type: 'birthday' },
  { season: 'Fall', day: 16, title: 'Harvest Grange Fair', type: 'festival' },
  { season: 'Fall', day: 27, title: 'Spirit Eve Lanterns', type: 'festival' },
  { season: 'Winter', day: 8, title: 'Festival of Ice', type: 'festival' },
  { season: 'Winter', day: 15, title: 'Bram (Miner) Birthday', type: 'birthday' },
  { season: 'Winter', day: 25, title: 'Feast of the Winter Star', type: 'festival' },
];