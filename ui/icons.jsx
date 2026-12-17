// HomeHub's own navigation glyphs, drawn on a 24px grid to sit beside Astryx's icons.
const base = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
const mk = (children) => (props) => <svg {...base} {...props}>{children}</svg>;

export const HomeIcon = mk(<><path d="M3.5 10.2 12 3.5l8.5 6.7" /><path d="M5.5 8.8V19a1.5 1.5 0 0 0 1.5 1.5h3.5v-5.5a1.5 1.5 0 0 1 1.5-1.5h0a1.5 1.5 0 0 1 1.5 1.5v5.5H17a1.5 1.5 0 0 0 1.5-1.5V8.8" /></>);
export const WeatherIcon = mk(<><path d="M8.5 4.2V2.8M4.2 8.5H2.8M5.3 5.3l-1-1M12.4 5.3l1-1" /><path d="M5.9 11a3.6 3.6 0 0 1 6.4-3.2" /><path d="M7.5 20.5h9.8a3.7 3.7 0 0 0 .4-7.4 5 5 0 0 0-9.6 1.3 3.1 3.1 0 0 0-.6 6.1z" /></>);
export const ChoresIcon = mk(<><circle cx="5.5" cy="6.5" r="2" /><circle cx="5.5" cy="12.5" r="2" /><circle cx="5.5" cy="18.5" r="2" /><path d="M10.5 6.5h10M10.5 12.5h10M10.5 18.5h10" /></>);
export const GroceryIcon = mk(<><path d="M2.5 3.5h2.4l2.2 11.3a1.5 1.5 0 0 0 1.5 1.2h8.9a1.5 1.5 0 0 0 1.5-1.2l1.5-7.3H6" /><circle cx="9" cy="20" r="1.3" /><circle cx="17" cy="20" r="1.3" /></>);
export const RadioIcon = mk(<><circle cx="12" cy="12" r="2" /><path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.3 5.3a9.5 9.5 0 0 0 0 13.4M18.7 5.3a9.5 9.5 0 0 1 0 13.4" /></>);
export const MusicIcon = mk(<><path d="M9 18.5V5.8l11-2.3v12.7" /><circle cx="6.5" cy="18.5" r="2.5" /><circle cx="17.5" cy="16.2" r="2.5" /><path d="M9 9.6l11-2.3" /></>);
export const ToolsIcon = mk(<><rect x="3.5" y="3.5" width="7" height="7" rx="2" /><rect x="13.5" y="3.5" width="7" height="7" rx="2" /><rect x="3.5" y="13.5" width="7" height="7" rx="2" /><rect x="13.5" y="13.5" width="7" height="7" rx="2" /></>);
export const DogIcon = mk(<><ellipse cx="12" cy="16.2" rx="4.2" ry="3.6" /><ellipse cx="5.6" cy="10.6" rx="1.8" ry="2.3" /><ellipse cx="9.3" cy="6.6" rx="1.8" ry="2.4" /><ellipse cx="14.7" cy="6.6" rx="1.8" ry="2.4" /><ellipse cx="18.4" cy="10.6" rx="1.8" ry="2.3" /></>);
export const SettingsIcon = mk(<><circle cx="12" cy="12" r="3" /><path d="M10.3 2.8h3.4l.5 2.6 1.8.8 2.2-1.5 2.4 2.4-1.5 2.2.8 1.8 2.6.5v3.4l-2.6.5-.8 1.8 1.5 2.2-2.4 2.4-2.2-1.5-1.8.8-.5 2.6h-3.4l-.5-2.6-1.8-.8-2.2 1.5-2.4-2.4 1.5-2.2-.8-1.8-2.6-.5v-3.4l2.6-.5.8-1.8-1.5-2.2 2.4-2.4 2.2 1.5 1.8-.8z" /></>);
export const StandbyIcon = mk(<><rect x="2.5" y="5.5" width="19" height="13" rx="2.5" /><path d="M12 9v3l2 1.5" /></>);
