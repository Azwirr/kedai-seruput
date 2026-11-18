// The cafe works on Jakarta time (WIB). Queue numbers reset at midnight WIB.
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Returns the business day as YYYY-MM-DD in Jakarta time. */
export function jakartaDay(date = new Date()) {
  return dayFormatter.format(date);
}

/** When a Jakarta business day (YYYY-MM-DD) starts, as an ISO time like the ones stored on orders. WIB has no DST. */
export function jakartaDayStart(day) {
  return new Date(`${day}T00:00:00+07:00`).toISOString();
}
