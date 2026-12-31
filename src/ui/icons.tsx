// One hand-drawn set: 24 px grid, 1.75 px lines, the colour of the text around it.
const PATHS = {
  move: "M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8.5 13h7M13 10.5l2.5 2.5-2.5 2.5",
  menu: "M4 7h16M4 12h16M4 17h16",
  list: "M4 6h16M4 12h16M4 18h16",
  files: "M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  storage: "M12 3a9 9 0 1 0 9 9h-9zM15.5 3.6A9 9 0 0 1 20.4 8.5h-4.9z",
  store: "M5 8h14l1 11a1.5 1.5 0 0 1-1.5 1.6h-13A1.5 1.5 0 0 1 4 19zM8.5 11V7a3.5 3.5 0 0 1 7 0v4",
  transfers: "M8 20V5M4 9l4-4 4 4M16 4v15M12 15l4 4 4-4",
  home: "M4 11l8-7 8 7v8.5a1 1 0 0 1-1 1h-4.5V14h-5v6.5H5a1 1 0 0 1-1-1z",
  mods: "M12 3l8.5 4.5L12 12 3.5 7.5zM3.5 12l8.5 4.5 8.5-4.5M3.5 16.5L12 21l8.5-4.5",
  cheats: "M13 3L5 13.5h6L10 21l8.5-11H12.5z",
  captures: "M4 7.5h3.5L9 5h6l1.5 2.5H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1zM12 9.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
  games: "M7.5 7h9a5 5 0 0 1 4.9 4l.6 4a3 3 0 0 1-5.3 2.3L15 15H9l-1.7 2.3A3 3 0 0 1 2 15l.6-4a5 5 0 0 1 4.9-4zM8 9.5v3M6.5 11h3M15.5 10v.01M17.5 12.3v.01",
  library: "M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z",
  plugins: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
  saves: "M5 4h11l3 3v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 4v5h7V4M8 20v-6h8v6",
  backups: "M4 4h16v5H4zM5.5 9v11h13V9M10 13h4",
  cog: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 5.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
  connect: "M5 12.5a10 10 0 0 1 14 0M8 15.7a5.6 5.6 0 0 1 8 0M2 9.2a14.2 14.2 0 0 1 20 0M12 19v.01",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4.5 4.5",
  refresh: "M20 11a8 8 0 0 0-14.3-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14.3 4L20 15M20 20v-5h-5",
  folderAdd: "M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10.5v5M9.5 13h5",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v3a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-3",
  download: "M12 4v12M7 11l5 5 5-5M4 16v3a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-3",
  trash: "M4 7h16M9.5 7V4h5v3M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5",
  edit: "M4 20l1-4.5L16 4.5a2 2 0 0 1 3 0l.5.5a2 2 0 0 1 0 3L8.5 19z",
  copy: "M9 9h11v11H9zM5.5 15H4V4h11v1.5",
  hash: "M9.5 4l-2 16M16.5 4l-2 16M4.5 9h16M3.5 15h16",
  check: "M4.5 12.5l5 5 10-11",
  warn: "M12 4L2.5 20h19zM12 10v4.5M12 17v.01",
  bad: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5v5.5M12 16.2v.01",
  close: "M6 6l12 12M18 6L6 18",
  pause: "M8 5v14M16 5v14",
  stop: "M6.5 6.5h11v11h-11z",
  play: "M7 4.5v15l12-7.5z",
  info: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 11v5.5M12 7.5v.4",
  clock: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7.5V12l3 2",
  update: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 16V8M8.5 11.5L12 8l3.5 3.5",
  history: "M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5M12 8v4.5l3 2",
  shred: "M4 7h16M9.5 7V4h5v3M6 7l1 13h10l1-13M10 11.5l4 4.5M14 11.5l-4 4.5",
  folderUp: "M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 16v-5.5M9.5 12.8l2.5-2.5 2.5 2.5",
  clip: "M8 5H6v16h12V5h-2M9 3h6v4H9zM9 12h6M9 16h4",
  columns: "M4 5h16v14H4zM9.3 5v14M14.7 5v14",
  back: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  panes: "M4 5h16v14H4zM12 5v14",
  more: "M5 12v.01M12 12v.01M19 12v.01",
  up: "M12 20V5M6 11l6-6 6 6",
  down: "M12 4v15M6 13l6 6 6-6",
  external: "M13 4h7v7M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  credits: "M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z",
  power: "M12 3v9M6.5 6.5a8 8 0 1 0 11 0",
  plus: "M12 5v14M5 12h14",
  card: "M6 3h8.5L19 7.5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 6.5v3M12 6.5v3M15 8v1.5",
  computer: "M3 5h18v11H3zM9 20h6M12 16v4",
  log: "M5 4h14v16H5zM8.5 8.5h7M8.5 12h7M8.5 15.5h4",
  file: "M6 3h8l4.5 4.5V21H6zM14 3v5h4.5",
  text: "M6 3h8l4.5 4.5V21H6zM14 3v5h4.5M9 12.5h6M9 16h6",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15 9v.01",
  archive: "M4 4h16v5H4zM5.5 9v11h13V9M12 11v1M12 14v1M12 17v.01",
  app: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM10 8.5v7l5.5-3.5z",
  disc: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
} as const;
export type IconName = keyof typeof PATHS;
export function Icon({ n, size = 16 }: { n: IconName; size?: number }) {
  return <svg className="ic" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[n]} /></svg>;
}
/** The icon for a file on the SD card, from its extension. */
export function fileIcon(name: string): IconName {
  const x = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? "";
  if (/^(nro|nso|bin|elf)$/.test(x)) return "app";
  if (/^(nsp|nsz|xci|xcz|nup)$/.test(x)) return "games";
  if (/^(iso|wbfs|rvz|cue|chd|gcm|wua|ciso)$/.test(x)) return "disc";
  if (/^(zip|7z|rar|tar|gz|xz)$/.test(x)) return "archive";
  if (/^(png|jpe?g|gif|bmp|webp|dds)$/.test(x)) return "image";
  if (/^(txt|ini|json|cfg|conf|log|md|xml|toml|ya?ml)$/.test(x)) return "text";
  return "file";
}
