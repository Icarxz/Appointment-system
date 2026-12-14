// What a faculty member or Dean is told when the Admin adds, renames or deletes one of their schedule tabs
// (owner decision 2026-12-11, option A). The route sends it only when someone other than the owner made the change.
// Saves and "Set active" / Alternate weekly have their own notices in routes/scheduleSets.js.

// fromPdf: the schedule was made from a schedule PDF (Add schedule > Import from PDF).
function tabAddedNotice(name, copiedFrom, fromPdf = false) {
  return {
    type: 'SCHEDULE_CHANGED',
    title: 'A schedule was added for you',
    message: copiedFrom
      ? `The Admin added the schedule ${name}, a copy of ${copiedFrom}.`
      : `The Admin added the schedule ${name}${fromPdf ? ' from a schedule PDF' : ''}.`,
    page: 'schedule',
  };
}

function tabRenamedNotice(from, to) {
  return {
    type: 'SCHEDULE_CHANGED',
    title: 'Your schedule was renamed',
    message: `The Admin renamed your schedule ${from} to ${to}.`,
    page: 'schedule',
  };
}

function tabDeletedNotice(name, importsCancelled = 0) {
  const imports = importsCancelled === 1
    ? ' Its scheduled import was cancelled.'
    : importsCancelled > 1 ? ` Its ${importsCancelled} scheduled imports were cancelled.` : '';
  return {
    type: 'SCHEDULE_CHANGED',
    title: 'Your schedule was deleted',
    message: `The Admin deleted your schedule ${name}.${imports}`,
    page: 'schedule',
  };
}

module.exports = { tabAddedNotice, tabRenamedNotice, tabDeletedNotice };
