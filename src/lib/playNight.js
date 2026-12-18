// The game night a match belongs to (NZ time; anything before 6am counts as the night before).
// Graphs draw one point per night, so a night of several matches is one smooth rise, not a staircase.
export function playNight(iso) {
  return new Date(new Date(iso).getTime() - 6 * 3600 * 1000)
    .toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' })
}
