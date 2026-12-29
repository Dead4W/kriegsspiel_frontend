/** New Year decorations are shown from December 20 to January 7 inclusive, local time. */
export function isNewYearSeason(date = new Date()): boolean {
  const month = date.getMonth()
  const day = date.getDate()
  return (month === 11 && day >= 20) || (month === 0 && day <= 7)
}
