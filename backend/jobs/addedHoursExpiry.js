const cron = require('node-cron');
const { notifyEndedAddedHours } = require('../utils/addedHoursExpiry');

// Doc 3 Q7: every hour (and once at startup), owners of "This week only" added hours that have ended get their one
// in-app notice. The same check also runs when the owner loads notifications, so a sleeping host still catches up.
const startAddedHoursExpiry = () => {
  console.log('Added Hours Expiry Job Initialized');
  const run = () => notifyEndedAddedHours().catch(e => console.error('Added hours expiry job failed:', e.message));
  run();
  cron.schedule('5 * * * *', run, { timezone: 'Asia/Manila' });
};

module.exports = startAddedHoursExpiry;
