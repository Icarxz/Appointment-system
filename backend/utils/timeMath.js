// Converts "14:30" into 870 (minutes from midnight)
const timeToMinutes = (timeStr) => {
  if (!timeStr) return 0;
  const [hours, minutes] = timeStr.split(':').map(Number);
  return (hours * 60) + minutes;
};

// The Interval Overlap Engine
const isOverlapping = (newStartStr, existingEvents, newDuration = 60) => {
  const newStart = timeToMinutes(newStartStr);
  const newEnd = newStart + (Number(newDuration) || 60);

  return existingEvents.some(event => {
    const existingStart = timeToMinutes(event.startTime || event.time);
    const existingEnd = event.endTime ? timeToMinutes(event.endTime) : existingStart + (Number(event.duration) || 60);
    
    // The mathematical absolute for collision detection
    return (newStart < existingEnd) && (existingStart < newEnd);
  });
};

// When a consultation ends: "10:30" and 45 give "11:15". Old appointments have no length and count as 60 minutes.
const endTimeOf = (timeStr, duration) => {
  if (!/^\d{1,2}:\d{2}$/.test(String(timeStr || ''))) return '';
  const end = timeToMinutes(timeStr) + (Number(duration) || 60);
  return `${String(Math.floor(end / 60) % 24).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
};

module.exports = { timeToMinutes, isOverlapping, endTimeOf };
