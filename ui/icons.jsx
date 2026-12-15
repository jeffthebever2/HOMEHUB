// HomeHub's own navigation glyphs, drawn on a 24px grid to sit beside Astryx's icons.
const base = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
const mk = (children) => (props) => <svg {...base} {...props}>{children}</svg>;

export const HomeIcon = mk(<><path d="M3 9.5L12 3l9 6.5V20a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V9.5z" /><path d="M9 21V12h6v9" /></>);
export const WeatherIcon = mk(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M4.2 4.2l1.4 1.4M2 12h2M4.2 19.8l1.4-1.4M12 22v-2M19.8 19.8l-1.4-1.4M22 12h-2M19.8 4.2l-1.4 1.4" /></>);
export const ChoresIcon = mk(<><rect x="3" y="3" width="18" height="18" rx="2.5" /><path d="M8 12l3 3 5-5" /></>);
export const GroceryIcon = mk(<><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" /><path d="M3 6h18" /><path d="M16 10a4 4 0 0 1-8 0" /></>);
export const RadioIcon = mk(<><rect x="2" y="8" width="20" height="13" rx="2" /><path d="M6 8l6-5 6 5" /><circle cx="8" cy="14.5" r="2" /><path d="M13 13h4M13 16h4" /></>);
export const MusicIcon = mk(<><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>);
export const ToolsIcon = mk(<><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><path d="M17.5 14v7M14 17.5h7" /></>);
export const DogIcon = mk(<><path d="M8.5 14.5s-1.5 1-1.5 3 1.5 3 5 3 5-1 5-3-1.5-3-1.5-3" /><path d="M9 9c0-1.66 1.34-3 3-3s3 1.34 3 3c0 2-1.5 3.5-3 5-1.5-1.5-3-3-3-5z" /></>);
export const SettingsIcon = mk(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>);
export const StandbyIcon = mk(<><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></>);
