// How a header note's {today} and {year} read ("Dec 11, 2026", "2026"), on the server (app/layout.tsx, in the
// site's time zone) and in the browser (components/LiveDate.tsx, the visitor's own). Not a client file, so the
// server can call it.
export const formatToday = (d: Date, year: boolean, timeZone?: string) =>
  year ? d.toLocaleDateString('en-US', { year: 'numeric', timeZone }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone });
