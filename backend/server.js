// Load backend/.env BEFORE anything else: the job files below load the mailer, which needs EMAIL_USER and
// EMAIL_APP_PASSWORD. (Loading .env later left the mailer without credentials, so no email was ever sent.)
require('dotenv').config();
const startConsultationReminder = require('./jobs/consultationReminder');
const startMissedAppointments = require('./jobs/missedAppointments');
const startPendingExpiry = require('./jobs/pendingExpiry');
const startOutcomePrompt = require('./jobs/outcomePrompt');
const startScheduleImportActivation = require('./jobs/scheduleImportActivation');
const startSemesterCarryOver = require('./jobs/semesterCarryOver');
const startAddedHoursExpiry = require('./jobs/addedHoursExpiry');
const startRescheduleExpiry = require('./jobs/rescheduleExpiry'); // CCIS Sync 17: unanswered new-time offers lapse
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const { TRUSTED_PROXIES } = require('./utils/trustedProxies');
const { errorHandler } = require('./utils/errorReply');

// Initialize the Express app
const app = express();
app.set('trust proxy', TRUSTED_PROXIES); // so the request limits count each visitor, not Render's own address

// Middleware
// Only the frontend URL(s) listed in .env may call this API from a browser.
// FRONTEND_URL can be a single URL ("http://localhost:5173") or a comma-separated
// list ("http://localhost:5173,https://your-deployed-site.vercel.app").
const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:5173')
  .split(',')
  .map(origin => origin.trim());

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (e.g. curl, Postman, server-to-server) and
    // any origin explicitly listed in FRONTEND_URL.
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
}));
app.use(express.json()); // Allows the server to accept JSON data in requests

// ROUTES
const facultyRoutes = require('./routes/faculty');
app.use('/api/faculty', facultyRoutes);
app.use('/api/faculty', require('./routes/scheduleSets')); // Doc 4: schedule tabs (add, rename, delete, Set active, per-tab save)
app.use('/api/faculty', require('./routes/reschedule')); // CCIS Sync 17: a new time for an approved consultation appointment

const authRoutes = require('./routes/auth');
app.use('/api/auth', authRoutes); // This adds the /api/auth prefix

const scheduleImportRoutes = require('./routes/scheduleImport');
app.use('/api/schedule-import', scheduleImportRoutes); // Faculty Schedule PDF Importer: review and check a draft (Faculty own / Admin)

const analyticsRoutes = require('./routes/analytics');
app.use('/api/analytics', analyticsRoutes); // Reports & Analytics (Admin/Dean only)

const historyRoutes = require('./routes/history');
app.use('/api/history', historyRoutes);

const termRoutes = require('./routes/terms');
app.use('/api/terms', termRoutes);

// Connect to MongoDB
mongoose.connect(process.env.MONGO_URI)
  .then(() => {
    console.log('Connected to MongoDB Atlas Cloud');

    startConsultationReminder();
    startMissedAppointments();
    startPendingExpiry();
    startOutcomePrompt();
    startScheduleImportActivation();
    startSemesterCarryOver();
    startAddedHoursExpiry();
    startRescheduleExpiry();

    // Doc 1: say plainly if schedule rows still have no semester (scripts/migrateScheduleSemesters.js has not run).
    // The server keeps working either way: such rows are read as each faculty member's only schedule.
    Promise.all(['Schedule', 'ConsultationHours', 'AddedConsultationHours'].map(m => mongoose.model(m).countDocuments({ semesterKey: null })))
      .then(n => { const total = n.reduce((a, b) => a + b, 0); if (total) console.warn(`[schedule] ${total} schedule rows have no semester yet. Run: node scripts/migrateScheduleSemesters.js`); })
      .catch(err => console.error('[schedule] semester check failed:', err.message));

    // Say plainly at startup whether email works (it never blocks or stops the server).
    require('./utils/mailer').logMailerStatus().catch(err => console.error('[email] status check failed:', err.message));

    // Only start listening for requests AFTER the database connects
    const PORT = process.env.PORT || 5000;
    app.listen(PORT, () => {
      console.log(`🚀 Server is running on port ${PORT}`);
    });
  })
  .catch((error) => {
    console.error('Cloud Connection Error:', error.message);
  });

// A simple test route to make sure the server is alive
app.get('/', (req, res) => {
  res.send('Faculty Attendance API is running...');
});

app.use(errorHandler); // keep this last: it answers the errors that no route caught

module.exports = app; // for routes/loginLimit.test.js, which replaces the database connection first
