// What the browser is told when something fails. Only sentences written for the user are sent; the real error (database
// addresses, field names, stack traces) goes to the server log.

const SERVER_ERROR = 'Something went wrong on our side. Please try again. If it keeps happening, tell your administrator.';

// Throw this when the problem is in what the person sent; its message is shown to them.
class UserError extends Error {}

// The sentences of our own validators (models/User.js: the ID formats). The database library's own texts are left out.
const ownValidationText = (error) => Object.values(error.errors || {})
  .filter((e) => e.kind === 'user defined').map((e) => e.message).join(' ');

// Names the route, not the address: an address can hold a search or an id.
const logError = (req, error) => console.error(`[error] ${req.method} ${req.baseUrl}${req.route ? req.route.path : ''}:`, (error && error.stack) || error);

// For the catch of a route. `fallback` is the sentence shown when the error is not one written for the user.
function sendError(res, error, fallback) {
  if (error instanceof UserError) return res.status(400).json({ error: error.message });
  const name = error && error.name;
  if (name === 'ValidationError') {
    const own = ownValidationText(error);
    if (!own) logError(res.req, error);
    return res.status(400).json({ error: own || fallback });
  }
  logError(res.req, error);
  return res.status(name === 'CastError' ? 400 : 500).json({ error: fallback }); // CastError: a malformed id
}

// The last middleware in server.js: errors no route caught. Without it Express answers with a web page and the stack trace.
function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = error && (error.status || error.statusCode);
  if (status === 413) return res.status(413).json({ error: 'That is too large to send. Try a smaller file or less text.' });
  if (status >= 400 && status < 500) return res.status(status).json({ error: 'The request could not be read. Refresh the page and try again.' });
  logError(req, error);
  return res.status(500).json({ error: SERVER_ERROR });
}

module.exports = { UserError, sendError, errorHandler };
